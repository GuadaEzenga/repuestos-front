import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { coincideTexto } from '../utils/busqueda';
import { parseNumero } from '../utils/numero';
import { useUi } from '../context/UiContext';
import FacturacionForm from '../components/FacturacionForm';
import { METODOS_PAGO, calcularTotalVenta, clienteEsTecnico, esMetodoCredito, labelMetodo, opcionesCuotas, formatoPct } from '../utils/pagos';
import { precioListaProducto, textoOferta, aplicaOferta } from '../utils/ofertas';
import Miniatura from '../components/Miniatura';
import { lineasCarritoDesdeItems } from '../utils/kits';

function formatoMoneda(valor) {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(valor || 0);
}

// Evita mostrar cosas como 0.30000000000000004 por errores de redondeo de
// coma flotante al multiplicar cantidades.
function redondearCantidad(valor) {
  return Math.round((valor + Number.EPSILON) * 10000) / 10000;
}

// La cantidad de una línea del carrito puede ser momentáneamente un texto
// a medio escribir (ej. "2," mientras se tipea "2,5"), así que para
// cualquier cuenta (subtotales, +1, envío al backend) se interpreta con
// esto en vez de asumir que ya es un número.
function cantidadNum(l) {
  return parseNumero(l.cantidad) ?? 0;
}

export default function NuevaVenta() {
  const { toast } = useUi();
  const buscadorRef = useRef(null);
  const [productos, setProductos] = useState([]);
  const [productosPorId, setProductosPorId] = useState({});
  const [grupos, setGrupos] = useState([]);
  const [gruposPorId, setGruposPorId] = useState({});
  const [config, setConfig] = useState(null);
  const [clientesTodos, setClientesTodos] = useState([]);
  const [presupuestos, setPresupuestos] = useState([]);

  const [busqueda, setBusqueda] = useState('');
  const [buscadorEnfocado, setBuscadorEnfocado] = useState(false);
  // Pantalla de revision antes de guardar y emitir la factura.
  const [revisando, setRevisando] = useState(false);
  // Precio de tecnico sin cargar un cliente de la agenda.
  const [tecnicoManual, setTecnicoManual] = useState(false);
  // Venta fiada: el cliente la paga despues. El precio sale de la forma de pago elegida.
  const [enCuenta, setEnCuenta] = useState(false);
  const [tituloCC, setTituloCC] = useState('');
  const [clienteBuscadorEnfocado, setClienteBuscadorEnfocado] = useState(false);
  const [presupuestoCargado, setPresupuestoCargado] = useState(null); // numero del presupuesto que se cargo al carrito, si vino de ahi
  const [presupuestoYaFacturado, setPresupuestoYaFacturado] = useState(false);
  // Lineas del carrito: producto suelto {kind:'producto', id, codigo, descripcion, cantidad, precioEstimado, descuentoPct}
  // o grupo/kit como UNA sola linea escalable {kind:'grupo', id, descripcion, cantidad, precioEstimado, descuentoPct, componentes:[{producto_id,descripcion,cantidadPorGrupo,precioEstimado}]}
  const [carrito, setCarrito] = useState([]);
  const [expandido, setExpandido] = useState({}); // { [idx]: true } -- ver los productos dentro de un grupo
  const [lineasSeleccionadas, setLineasSeleccionadas] = useState(new Set()); // idx seleccionados para aplicar descuento en lote
  const [descuentoLote, setDescuentoLote] = useState('');
  // Texto a medio escribir de la cantidad de un producto dentro de un kit
  // (mismo motivo que con la cantidad del carrito: mientras se tipea "2,5"
  // no se puede ir convirtiendo a numero en cada letra, si no la coma
  // desaparece). Clave: `${idxLinea}-${producto_id}`.
  const [textoComponente, setTextoComponente] = useState({});

  // Seleccion multiple en los resultados de busqueda, para agregar varios
  // productos/kits al carrito de una sola vez.
  const [seleccionBusqueda, setSeleccionBusqueda] = useState(new Set()); // claves `${kind}-${id}`

  const [clienteSeleccionado, setClienteSeleccionado] = useState(null);
  const [busquedaCliente, setBusquedaCliente] = useState('');
  const [mostrarNuevoCliente, setMostrarNuevoCliente] = useState(false);
  const [guardandoClienteRapido, setGuardandoClienteRapido] = useState(false);
  const [nuevoCliente, setNuevoCliente] = useState({ nombre: '', telefono: '', es_tecnico: true });

  const [metodoPago, setMetodoPago] = useState('efectivo');
  const [cuotas, setCuotas] = useState(1);
  // Como se factura la venta (todas se facturan): lo arma FacturacionForm.
  const [facturacionVenta, setFacturacionVenta] = useState({ facturacion: { modo: 'mi' }, valido: true, error: null });
  const [montoRecibido, setMontoRecibido] = useState('');
  const [notas, setNotas] = useState('');
  const [totalManual, setTotalManual] = useState('');
  // Kits en el comprobante: false = solo nombre y precio del kit.
  const [detalleKits, setDetalleKits] = useState(false);

  const [guardando, setGuardando] = useState(false);
  const [errorVenta, setErrorVenta] = useState(null);
  const [ventaCreada, setVentaCreada] = useState(null);
  // "Guardar como presupuesto": cuando el cliente no compra ahora y querés
  // dejar la cotización guardada.
  const [mostrarComoPresupuesto, setMostrarComoPresupuesto] = useState(false);
  const [tituloPresupuesto, setTituloPresupuesto] = useState('');
  const [guardandoPresupuesto, setGuardandoPresupuesto] = useState(false);
  const [presupuestoGuardado, setPresupuestoGuardado] = useState(null);

  const [facturando, setFacturando] = useState(false);
  // Reintento de factura si AFIP fallo al confirmar la venta.
  const [facturacionReintento, setFacturacionReintento] = useState({ facturacion: { modo: 'mi' }, valido: true, error: null });
  const [resultadoFactura, setResultadoFactura] = useState(null);
  const [errorFactura, setErrorFactura] = useState(null);
  const [pdfUrl, setPdfUrl] = useState(null);
  const [cargandoPdf, setCargandoPdf] = useState(false);

  useEffect(() => {
    api.get('/productos', { pageSize: 2000 }).then((data) => {
      const ordenados = [...data.productos].sort((a, b) => (a.descripcion || '').localeCompare(b.descripcion || '', 'es', { sensitivity: 'base' }));
      setProductos(ordenados);
      const mapa = {};
      for (const p of ordenados) mapa[p.id] = p;
      setProductosPorId(mapa);
    });
    api.get('/grupos').then((data) => {
      const ordenados = [...data.grupos].sort((a, b) => (a.nombre || '').localeCompare(b.nombre || '', 'es', { sensitivity: 'base' }));
      setGrupos(ordenados);
      const mapa = {};
      for (const g of ordenados) mapa[g.id] = g;
      setGruposPorId(mapa);
    });
    api.get('/config').then((data) => setConfig(data));
    api.get('/clientes', { pageSize: 2000 }).then((data) => {
      const ordenados = [...data.clientes].sort((a, b) => `${a.nombre || ''} ${a.apellido || ''}`.localeCompare(`${b.nombre || ''} ${b.apellido || ''}`, 'es', { sensitivity: 'base' }));
      setClientesTodos(ordenados);
    });
    api.get('/presupuestos', { pageSize: 200 }).then((data) => setPresupuestos(data.presupuestos));
    buscadorRef.current?.focus();
  }, []);

  // Evita que un click adentro del listado de resultados (checkbox, item,
  // botón de agregar seleccionados) le sague el foco al buscador -- eso es
  // lo que hacía que la tabla se cierre y se vuelva a abrir sola, o que el
  // click en un producto no cargue nada (el <ul> se desmontaba a mitad del
  // click). Al frenar el mousedown, el input nunca pierde el foco mientras
  // se interactúa con SUS PROPIOS resultados, y el onBlur solo actúa cuando
  // se hace click realmente afuera.
  function evitarPerderFoco(e) {
    e.preventDefault();
  }

  // Todos los clientes de la agenda son tecnicos -- si hay uno seleccionado,
  // se usa la tabla de descuentos tecnico; si no (venta de mostrador), la
  // publica. Misma logica que el backend (ver utils/pagos.js).
  const esTecnico = clienteEsTecnico(clienteSeleccionado) || tecnicoManual;

  // Precio de cada línea: se calcula en vivo con la forma de pago elegida,
  // porque los productos en oferta tienen un precio distinto según el método
  // (ver utils/ofertas.js). Si el producto no está en la lista cargada se usa
  // el precio guardado en la línea.
  const contextoPrecio = { metodo: metodoPago, esTecnico, cuotas: esMetodoCredito(metodoPago) ? cuotas : 1 };
  function precioUnitarioProducto(productoId, respaldo) {
    const v = precioListaProducto(productosPorId[productoId], config, contextoPrecio);
    return v ?? respaldo ?? 0;
  }
  function precioLinea(l) {
    if (l.kind === 'grupo') {
      return (l.componentes || []).reduce((acc, c) => acc + precioUnitarioProducto(c.producto_id, c.precioEstimado) * c.cantidadPorGrupo, 0);
    }
    return precioUnitarioProducto(l.id, l.precioEstimado);
  }
  // OFERTA en el carrito solo si de verdad se aplica (es más barata que el
  // precio normal para este cliente y forma de pago).
  function lineaEnOferta(l) {
    if (l.kind === 'grupo') return (l.componentes || []).some((c) => aplicaOferta(productosPorId[c.producto_id], config, contextoPrecio));
    return aplicaOferta(productosPorId[l.id], config, contextoPrecio);
  }

  // Igual que el programa original: apenas se hace click en el buscador (sin
  // escribir nada todavía) ya se muestran productos, y a medida que se
  // escribe busca por palabras sueltas, en cualquier orden, sin importar
  // mayúsculas/minúsculas ni tildes (ver utils/busqueda.js).
  const resultadosBusqueda = useMemo(() => {
    if (!buscadorEnfocado) return [];
    const hayQuery = busqueda.trim() !== '';
    const prods = productos
      // Los productos sin stock no aparecen en la búsqueda.
      .filter((p) => Number(p.stock) > 0)
      .filter((p) => !hayQuery || coincideTexto(`${p.codigo || ''} ${p.descripcion || ''}`, busqueda))
      .map((p) => ({ kind: 'producto', id: p.id, codigo: p.codigo, descripcion: p.descripcion, precio: p.precio_lista ?? p.precio, stock: p.stock, cantidad_imagenes: p.cantidad_imagenes, oferta: textoOferta(p, labelMetodo, formatoMoneda) }));
    const grps = grupos
      .filter((g) => !hayQuery || coincideTexto(g.nombre, busqueda))
      .map((g) => ({ kind: 'grupo', id: g.id, descripcion: g.nombre, cantidad_productos: g.cantidad_productos }));
    return [...grps, ...prods];
  }, [busqueda, buscadorEnfocado, productos, grupos]);

  async function agregarAlCarrito(item) {
    if (item.kind === 'producto') {
      setCarrito((prev) => {
        const existente = prev.find((l) => l.kind === 'producto' && l.id === item.id);
        if (existente) {
          return prev.map((l) => (l === existente ? { ...l, cantidad: cantidadNum(l) + 1 } : l));
        }
        return [...prev, { kind: 'producto', id: item.id, codigo: item.codigo, descripcion: item.descripcion, cantidad: 1, precioEstimado: item.precio, descuentoPct: 0 }];
      });
    } else {
      // Grupo/kit: UNA sola linea escalable. "cantidad" es cuantos grupos
      // completos se llevan -- si ya esta en el carrito, suma 1 grupo mas.
      const yaEstaba = carrito.some((l) => l.kind === 'grupo' && l.id === item.id);
      if (yaEstaba) {
        setCarrito((prev) => prev.map((l) => (l.kind === 'grupo' && l.id === item.id ? { ...l, cantidad: cantidadNum(l) + 1 } : l)));
        return;
      }

      // Los items de cada kit ya vinieron con el listado de /grupos (ver el
      // useEffect de carga inicial), asi que elegir un kit no espera ningun
      // pedido de red nuevo -- queda instantaneo.
      const grupo = gruposPorId[item.id];
      const componentes = (grupo?.items || []).map((comp) => ({
        producto_id: comp.producto_id,
        descripcion: comp.descripcion,
        cantidadPorGrupo: Number(comp.cantidad),
        precioEstimado: (productosPorId[comp.producto_id]?.precio_lista ?? productosPorId[comp.producto_id]?.precio) || 0,
      }));
      const precioPorGrupo = componentes.reduce((acc, c) => acc + c.precioEstimado * c.cantidadPorGrupo, 0);
      setCarrito((prev) => [...prev, { kind: 'grupo', id: item.id, descripcion: item.descripcion, cantidad: 1, precioEstimado: precioPorGrupo, descuentoPct: 0, componentes, modificado: false }]);
    }
  }

  // El campo de cantidad de cada producto del kit muestra y edita el TOTAL
  // para esta venta (cantidadPorGrupo × cantidad de kits de la línea), no la
  // receta "por kit" -- así, si arriba subís la cantidad de kits (ej. de 1 a
  // 2), cada producto adentro se duplica solo. Si en cambio se edita este
  // campo a mano, se recalcula la receta por kit (total ÷ cantidad de kits)
  // para que siga escalando bien si después se vuelve a cambiar la cantidad
  // de kits. A partir de ahí el kit queda "modificado" y se manda a vender
  // como productos sueltos (no como grupo_id), para respetar la modificacion.
  function claveComponente(idxLinea, producto_id) {
    return `${idxLinea}-${producto_id}`;
  }

  // Deja el texto tal cual mientras se tipea (sin convertir a número en cada
  // letra) -- recien al salir del campo o al usar las flechitas se aplica
  // de verdad, con commitCantidadComponente.
  function cambiarCantidadComponente(idxLinea, producto_id, texto) {
    const limpio = texto.replace(/[^0-9.,]/g, '');
    setTextoComponente((prev) => ({ ...prev, [claveComponente(idxLinea, producto_id)]: limpio }));
  }

  function commitCantidadComponente(idxLinea, producto_id, totalDeseado) {
    setCarrito((prev) => prev.map((l, i) => {
      if (i !== idxLinea || l.kind !== 'grupo') return l;
      const cantidadKits = Math.max(0.01, cantidadNum(l) || 1);
      const componentes = l.componentes.map((c) => {
        if (c.producto_id !== producto_id) return c;
        return { ...c, cantidadPorGrupo: Math.max(0.01, totalDeseado) / cantidadKits };
      });
      const precioEstimado = componentes.reduce((acc, c) => acc + c.precioEstimado * c.cantidadPorGrupo, 0);
      return { ...l, componentes, precioEstimado, modificado: true };
    }));
    setTextoComponente((prev) => {
      const { [claveComponente(idxLinea, producto_id)]: _omitida, ...resto } = prev;
      return resto;
    });
  }

  // Confirma lo que haya quedado tipeado (onBlur del campo de texto).
  function confirmarCantidadComponente(idxLinea, producto_id, totalActual) {
    const clave = claveComponente(idxLinea, producto_id);
    const texto = textoComponente[clave];
    const totalDeseado = texto !== undefined ? (parseNumero(texto) ?? totalActual) : totalActual;
    commitCantidadComponente(idxLinea, producto_id, totalDeseado);
  }

  // Para las flechitas +/-: suman o restan 1 al total ya mostrado (tenga en
  // cuenta lo que se esté tipeando, si hay algo a medio escribir).
  function ajustarCantidadComponente(idxLinea, producto_id, totalActual, delta) {
    commitCantidadComponente(idxLinea, producto_id, totalActual + delta);
  }

  // Saca un producto del kit para esta venta puntual (ej. el cliente no
  // quiere uno de los productos del kit).
  function quitarComponenteDeKit(idxLinea, producto_id) {
    setCarrito((prev) => prev.map((l, i) => {
      if (i !== idxLinea || l.kind !== 'grupo') return l;
      const componentes = l.componentes.filter((c) => c.producto_id !== producto_id);
      const precioEstimado = componentes.reduce((acc, c) => acc + c.precioEstimado * c.cantidadPorGrupo, 0);
      return { ...l, componentes, precioEstimado, modificado: true };
    }));
  }

  // Trae los productos de un presupuesto ya hecho al carrito de la venta, en
  // vez de tener que buscarlos y cargarlos de nuevo uno por uno. Se puede
  // seguir editando (agregar, sacar, cambiar cantidad) antes de confirmar --
  // el precio se recalcula con la configuración actual, como cualquier venta.
  async function cargarDesdePresupuesto(presupuestoId) {
    const detalle = await api.get(`/presupuestos/${presupuestoId}`);
    const lineasNuevas = lineasCarritoDesdeItems(detalle.items, productosPorId);
    // Elegir un presupuesto REEMPLAZA lo cargado (no se mezcla con el anterior).
    setCarrito(lineasNuevas);
    setExpandido({});
    setLineasSeleccionadas(new Set());
    setDescuentoLote('');
    setTotalManual('');
    setClienteSeleccionado(null);
    const clienteDelPresupuesto = detalle.cliente_id ? clientesTodos.find((c) => String(c.id) === String(detalle.cliente_id)) : null;
    setTecnicoManual(Number(detalle.descuento_tecnico_pct) === 1 && !clienteEsTecnico(clienteDelPresupuesto));
    setEnCuenta(false);
    setTituloCC('');
    setPresupuestoCargado(detalle.numero);
    setPresupuestoYaFacturado(!!detalle.afip_cae);
    setDetalleKits(!!detalle.detalle_kits);
    // Presupuesto con total cambiado a mano: se respeta ese total (y la forma
    // de pago con la que se acordó).
    if (detalle.total_calculado != null) {
      setTotalManual(String(Number(detalle.total)).replace('.', ','));
      if (detalle.metodo_pago) setMetodoPago(detalle.metodo_pago);
      if (detalle.cuotas) setCuotas(Number(detalle.cuotas));
      toast(`El presupuesto #${detalle.numero} tenía un total acordado a mano: se cargó ${formatoMoneda(Number(detalle.total))} como total final.`, { duration: 6000 });
    }
    if (detalle.cliente_id) {
      const cliente = clientesTodos.find((c) => String(c.id) === String(detalle.cliente_id));
      if (cliente) setClienteSeleccionado(cliente);
    }
  }

  async function agregarUnItem(item) {
    setBusqueda('');
    await agregarAlCarrito(item);
  }

  // Click directo en un resultado (a diferencia de Enter, que se usa para
  // cargar varios sin soltar el teclado): acá sí se cierra el listado
  // después de agregar, que es lo que se espera al hacer click en algo.
  async function agregarItemClick(item) {
    await agregarAlCarrito(item);
    setBusqueda('');
    setBuscadorEnfocado(false);
    buscadorRef.current?.blur();
  }

  // Enter en el buscador agrega el primer resultado sin soltar el teclado --
  // en el mostrador esto se usa todo el tiempo, vender sin tocar el mouse.
  function manejarKeyDownBuscador(e) {
    if (e.key === 'Enter' && resultadosBusqueda.length > 0) {
      e.preventDefault();
      agregarUnItem(resultadosBusqueda[0]);
    }
  }

  // Ctrl/Cmd+Enter en cualquier parte de la pantalla confirma la venta.
  function manejarKeyDownVenta(e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (carrito.length > 0 && !guardando) { if (facturacionVenta.facturacion?.modo === 'no') confirmarVenta(); else setRevisando(true); }
    }
  }

  function toggleSeleccionBusqueda(item) {
    const clave = `${item.kind}-${item.id}`;
    setSeleccionBusqueda((prev) => {
      const nuevo = new Set(prev);
      if (nuevo.has(clave)) nuevo.delete(clave); else nuevo.add(clave);
      return nuevo;
    });
  }

  // Agrega todos los productos/kits marcados con el checkbox de una sola vez.
  async function agregarSeleccionadosBusqueda() {
    const items = resultadosBusqueda.filter((r) => seleccionBusqueda.has(`${r.kind}-${r.id}`));
    for (const item of items) {
      await agregarAlCarrito(item);
    }
    setSeleccionBusqueda(new Set());
    setBusqueda('');
  }

  // Mientras se escribe, se guarda el texto tal cual (sin forzarlo a número
  // en cada letra) -- si no, en cuanto se tipeaba la "," de "2,5" el valor
  // se convertía de inmediato en "2" y la coma desaparecía, haciendo
  // imposible cargar un decimal. Recién al salir del campo (onBlur) se
  // normaliza a un número válido.
  function actualizarCantidad(idx, texto) {
    const limpio = texto.replace(/[^0-9.,]/g, '');
    setCarrito((prev) => prev.map((l, i) => (i === idx ? { ...l, cantidad: limpio } : l)));
  }

  function confirmarCantidad(idx) {
    setCarrito((prev) => prev.map((l, i) => (i === idx ? { ...l, cantidad: Math.max(0.01, parseNumero(l.cantidad) ?? 1) } : l)));
  }

  function quitarLinea(idx) {
    setCarrito((prev) => prev.filter((_, i) => i !== idx));
    setLineasSeleccionadas((prev) => {
      const nuevo = new Set();
      for (const i of prev) {
        if (i < idx) nuevo.add(i);
        else if (i > idx) nuevo.add(i - 1);
      }
      return nuevo;
    });
  }

  function toggleExpandido(idx) {
    setExpandido((prev) => ({ ...prev, [idx]: !prev[idx] }));
  }

  function toggleLineaSeleccionada(idx) {
    setLineasSeleccionadas((prev) => {
      const nuevo = new Set(prev);
      if (nuevo.has(idx)) nuevo.delete(idx); else nuevo.add(idx);
      return nuevo;
    });
  }

  // Aplica el mismo % de descuento a todas las lineas marcadas de una vez
  // (ej. "10% a estos 3 productos"). El backend ya soporta descuento_pct por
  // linea (carrito.js), esto solo lo setea en varias lineas juntas.
  function aplicarDescuentoLote() {
    const pct = parseNumero(descuentoLote);
    if (pct == null || lineasSeleccionadas.size === 0) return;
    setCarrito((prev) => prev.map((l, i) => (lineasSeleccionadas.has(i) ? { ...l, descuentoPct: pct } : l)));
    setLineasSeleccionadas(new Set());
    setDescuentoLote('');
  }

  function actualizarDescuentoLinea(idx, valor) {
    const pct = valor === '' ? 0 : Number(valor);
    setCarrito((prev) => prev.map((l, i) => (i === idx ? { ...l, descuentoPct: Number.isNaN(pct) ? 0 : pct } : l)));
  }

  const subtotalEstimado = carrito.reduce((acc, l) => acc + precioLinea(l) * cantidadNum(l) * (1 - (Number(l.descuentoPct) || 0) / 100), 0);

  const calculo = calcularTotalVenta({ subtotal: subtotalEstimado, metodo: metodoPago, esTecnico, config, cuotas: esMetodoCredito(metodoPago) ? cuotas : 1 });
  const { ajustePct, montoAjuste } = calculo;
  const totalEstimado = calculo.total;
  // Total que realmente se va a cobrar: el manual si se cargó, sino el estimado.
  const totalAcobrar = parseNumero(totalManual) ?? totalEstimado;
  // Vuelto en vivo: se recalcula en cada tecla mientras se escribe el monto
  // recibido, para que se vea de inmediato (no recién al confirmar la venta).
  const montoRecibidoNum = parseNumero(montoRecibido);
  const vueltoEnVivo = montoRecibidoNum != null ? montoRecibidoNum - totalAcobrar : null;

  // Busqueda de clientes instantanea y local (misma logica que productos):
  // apenas se hace foco en el campo se muestran clientes, y escribiendo se
  // busca por palabras sueltas en cualquier orden.
  function buscarClientes(texto) {
    setBusquedaCliente(texto);
  }

  const resultadosCliente = useMemo(() => {
    if (!clienteBuscadorEnfocado) return [];
    const hayQuery = busquedaCliente.trim() !== '';
    return clientesTodos
      .filter((c) => !hayQuery || coincideTexto(`${c.nombre || ''} ${c.apellido || ''} ${c.nombre_negocio || ''} ${c.facturacion_resumen || ''}`, busquedaCliente));
  }, [busquedaCliente, clienteBuscadorEnfocado, clientesTodos]);

  async function crearClienteAlVuelo() {
    if (!nuevoCliente.nombre.trim()) return;
    setGuardandoClienteRapido(true);
    try {
      const cliente = await api.post('/clientes', nuevoCliente);
      setClientesTodos((prev) => [cliente, ...prev]);
      setClienteSeleccionado(cliente);
      setMostrarNuevoCliente(false);
      setBusquedaCliente('');
      setClienteBuscadorEnfocado(false);
      setNuevoCliente({ nombre: '', telefono: '', es_tecnico: true });
      toast('Cliente creado ✓');
    } catch (err) {
      toast(err.message, { type: 'error', duration: 5000 });
    } finally {
      setGuardandoClienteRapido(false);
    }
  }

  function itemsParaEnviar() {
    return carrito.flatMap((l, idx) => {
      if (l.kind === 'grupo') {
        // Si el kit no se tocó, se manda como grupo_id (igual que siempre).
        // Si se modificó (se sacó o cambió la cantidad de algún producto), se
        // manda cada producto suelto con la cantidad ya ajustada para esta venta.
        if (!l.modificado) {
          return [{ grupo_id: l.id, cantidad: cantidadNum(l), descuento_pct: Number(l.descuentoPct) || 0 }];
        }
        // Igual se manda a qué kit pertenece cada producto, para que en el
        // comprobante/factura salga como una sola línea con el nombre del kit.
        return l.componentes.map((c) => ({
          producto_id: c.producto_id,
          cantidad: c.cantidadPorGrupo * cantidadNum(l),
          descuento_pct: Number(l.descuentoPct) || 0,
          kit: { grupo_id: l.id || null, nombre: l.descripcion, cantidad: cantidadNum(l), clave: idx },
        }));
      }
      return [{ producto_id: l.id, cantidad: cantidadNum(l), descuento_pct: Number(l.descuentoPct) || 0 }];
    });
  }

  async function confirmarVenta() {
    if (carrito.length === 0) return;
    if (enCuenta && !clienteSeleccionado) {
      setErrorVenta('Para dejar la venta en cuenta corriente elegí un cliente de la agenda.');
      setRevisando(false);
      return;
    }
    if (!facturacionVenta.valido) {
      setErrorVenta(facturacionVenta.error || 'Revisá los datos de facturación.');
      setRevisando(false);
      return;
    }
    setGuardando(true);
    setErrorVenta(null);
    try {
      const body = {
        cliente_id: clienteSeleccionado?.id || null,
        items: itemsParaEnviar(),
        metodo_pago: metodoPago,
        notas: notas || null,
        monto_recibido: metodoPago === 'efectivo' && montoRecibido ? parseNumero(montoRecibido) : null,
        total_manual: parseNumero(totalManual),
        detalle_kits: detalleKits,
        cuotas: esMetodoCredito(metodoPago) ? Number(cuotas) || 1 : null,
        facturacion: facturacionVenta.facturacion,
        tecnico: tecnicoManual,
        en_cuenta_corriente: enCuenta,
        titulo_cc: enCuenta ? tituloCC.trim() || null : null,
      };
      const venta = await api.post('/ventas', body);
      setRevisando(false);
      setVentaCreada(venta);
    } catch (err) {
      setErrorVenta(err.message);
    } finally {
      setGuardando(false);
    }
  }

  async function guardarComoPresupuesto() {
    if (carrito.length === 0) return;
    setGuardandoPresupuesto(true);
    setErrorVenta(null);
    try {
      const presupuesto = await api.post('/presupuestos', {
        cliente_id: clienteSeleccionado?.id || null,
        items: itemsParaEnviar(),
        metodo_pago: metodoPago,
        cuotas: esMetodoCredito(metodoPago) ? Number(cuotas) || 1 : null,
        notas: notas || null,
        titulo: tituloPresupuesto || null,
        detalle_kits: detalleKits,
        tecnico: tecnicoManual,
      });
      nuevaVentaLimpia();
      setPresupuestoGuardado(presupuesto);
      setPresupuestos((prev) => [presupuesto, ...prev]);
      toast(`Presupuesto #${presupuesto.numero} guardado ✓`);
    } catch (err) {
      setErrorVenta(err.message);
    } finally {
      setGuardandoPresupuesto(false);
    }
  }

  async function verPresupuestoGuardado() {
    try {
      const blob = await api.get(`/presupuestos/${presupuestoGuardado.id}/comprobante`);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
  }

  function nuevaVentaLimpia() {
    setMostrarComoPresupuesto(false);
    setTituloPresupuesto('');
    setPresupuestoGuardado(null);
    setCarrito([]);
    setExpandido({});
    setLineasSeleccionadas(new Set());
    setDescuentoLote('');
    setClienteSeleccionado(null);
    setTecnicoManual(false);
    setEnCuenta(false);
    setTituloCC('');
    setBusquedaCliente('');
    setMetodoPago('efectivo');
    setCuotas(1);
    setPresupuestoCargado(null);
    setPresupuestoYaFacturado(false);
    setMontoRecibido('');
    setNotas('');
    setTotalManual('');
    setDetalleKits(false);
    setVentaCreada(null);
    setErrorVenta(null);
    setResultadoFactura(null);
    setErrorFactura(null);
    setTimeout(() => buscadorRef.current?.focus(), 50);
  }

  async function descargarComprobante(formato) {
    const blob = await api.get(`/ventas/${ventaCreada.id}/comprobante`, formato ? { formato } : undefined);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${formato === 'comprobante' ? 'comprobante' : 'factura'}-venta-${ventaCreada.numero || ventaCreada.id}.pdf`;
    // Safari no dispara la descarga si el link no esta en el DOM.
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Reintentar la factura si AFIP fallo al confirmar la venta.
  async function emitirFactura() {
    if (!facturacionReintento.valido) return;
    setFacturando(true);
    setErrorFactura(null);
    try {
      const resultado = await api.post(`/ventas/${ventaCreada.id}/facturar`, {
        facturacion: facturacionReintento.facturacion,
        confirmar: true,
      });
      setResultadoFactura(resultado);
      setVentaCreada((v) => ({ ...v, ...resultado, factura_error: null }));
    } catch (err) {
      setErrorFactura(err.message);
    } finally {
      setFacturando(false);
    }
  }

  // El mismo endpoint /comprobante devuelve la factura con CAE una vez que
  // la venta ya tiene afip_cae (ver backend/utils/comprobante.js), asi que
  // alcanza con volver a pedirlo cuando cambia resultadoFactura para que el
  // visor pase de "comprobante interno" a "factura" sin tocar nada mas.
  useEffect(() => {
    if (!ventaCreada) { setPdfUrl(null); return; }
    let urlActual = null;
    let cancelado = false;
    setCargandoPdf(true);
    (async () => {
      try {
        const blob = await api.get(`/ventas/${ventaCreada.id}/comprobante`);
        if (cancelado) return;
        urlActual = URL.createObjectURL(blob);
        setPdfUrl(urlActual);
      } finally {
        if (!cancelado) setCargandoPdf(false);
      }
    })();
    return () => {
      cancelado = true;
      if (urlActual) URL.revokeObjectURL(urlActual);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ventaCreada, resultadoFactura]);

  // --- Pantalla de resultado despues de crear la venta ---
  if (ventaCreada) {
    const facturada = !!ventaCreada.afip_cae;
    // Efectivo sin factura a proposito (no es un error de AFIP).
    const sinFacturaElegido = !facturada && !ventaCreada.factura_error && (ventaCreada.sin_factura || ventaCreada.metodo_pago === 'efectivo');
    return (
      <div className="page">
        <div className="comprobante-pantalla">
          <h1 style={{ textAlign: 'center' }}>
            {facturada
              ? `Venta #${ventaCreada.numero} facturada`
              : sinFacturaElegido
                ? `Venta #${ventaCreada.numero} registrada (sin factura)`
                : `Venta #${ventaCreada.numero} registrada — PENDIENTE DE FACTURAR`}
          </h1>

          {!facturada && !sinFacturaElegido && (
            <div className="error-box" style={{ marginBottom: 12 }}>
              La venta se guardó pero AFIP no autorizó la factura: {ventaCreada.factura_error || errorFactura || 'error desconocido'}.
              Podés reintentar ahora o más tarde desde Ventas.
            </div>
          )}

          <div className="comprobante-visor panel">
            {cargandoPdf && <p className="muted">Generando comprobante...</p>}
            {!cargandoPdf && pdfUrl && (
              <iframe title="Comprobante" src={pdfUrl} className="comprobante-iframe" />
            )}
          </div>

          <div className="comprobante-acciones">
            {facturada && (
              <button type="button" onClick={() => descargarComprobante()} className="btn-primary">Descargar factura</button>
            )}
            <button type="button" onClick={() => descargarComprobante('comprobante')} className={facturada ? 'btn-secondary' : 'btn-primary'}>
              Descargar comprobante
            </button>
            <button type="button" onClick={nuevaVentaLimpia} className="btn-secondary">Nueva venta</button>
          </div>

          {!facturada && (
            <div className="factura-box">
              <p className="muted" style={{ marginTop: 0 }}>
                {sinFacturaElegido ? 'Si el cliente pide factura:' : 'Reintentar factura'} (se emite una factura real ante AFIP, no se puede deshacer).
              </p>
              <FacturacionForm clienteId={ventaCreada.cliente_id || null} onChange={setFacturacionReintento} compacto />
              {errorFactura && <p className="login-error">{errorFactura}</p>}
              <button type="button" onClick={emitirFactura} disabled={facturando || !facturacionReintento.valido} className="btn-danger" style={{ marginTop: 10 }}>
                {facturando ? 'Emitiendo...' : sinFacturaElegido ? 'Facturar' : 'Reintentar factura'}
              </button>
            </div>
          )}

          {facturada && (
            <div className="factura-box" style={{ textAlign: 'center' }}>
              <p style={{ margin: 0 }}><strong>CAE:</strong> {ventaCreada.afip_cae} — <strong>Vto.:</strong> {ventaCreada.afip_cae_vencimiento}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // --- Pantalla principal de carga de venta ---
  return (
    <div className="page">
      <h1>Nueva venta</h1>

      {presupuestoGuardado && (
        <div className="panel" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span>✓ Se guardó el <strong>presupuesto #{presupuestoGuardado.numero}</strong>{presupuestoGuardado.titulo ? ` (${presupuestoGuardado.titulo})` : ''}.</span>
          <button type="button" className="btn-secondary" onClick={verPresupuestoGuardado}>Ver PDF</button>
          <Link to="/presupuestos" className="btn-link">Ir a Presupuestos</Link>
          <button type="button" className="btn-link" onClick={() => setPresupuestoGuardado(null)} style={{ marginLeft: 'auto' }}>Cerrar</button>
        </div>
      )}

      <div className="venta-grid" onKeyDown={manejarKeyDownVenta}>
        <div>
          <div className="panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0 }}>Productos</h2>
              {presupuestos.length > 0 && (
                <select
                  value=""
                  onChange={(e) => e.target.value && cargarDesdePresupuesto(e.target.value)}
                  style={{ fontSize: 12 }}
                  title="Traer los productos de un presupuesto ya hecho"
                >
                  <option value="">Cargar desde un presupuesto...</option>
                  {presupuestos.map((p) => (
                    <option key={p.id} value={p.id}>
                      #{p.numero} - {p.titulo || 'SIN DESCRIPCIÓN'} ({String(p.fecha).slice(0, 10)})
                    </option>
                  ))}
                </select>
              )}
            </div>
            {presupuestoCargado && (
              <p className="muted" style={{ fontSize: 12, margin: '4px 0 10px' }}>
                Se cargaron los productos del presupuesto #{presupuestoCargado}. Podés agregar, sacar o editar lo que necesites antes de confirmar.
              </p>
            )}
            <input
              ref={buscadorRef}
              className="buscador"
              placeholder="Buscar por código o descripción... (Enter agrega el primero, Ctrl+Enter cobra)"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              onFocus={() => setBuscadorEnfocado(true)}
              onBlur={() => setTimeout(() => setBuscadorEnfocado(false), 150)}
              onKeyDown={manejarKeyDownBuscador}
            />
            {resultadosBusqueda.length > 0 && (
              <>
                <ul className="resultados-lista" onMouseDown={evitarPerderFoco}>
                  {resultadosBusqueda.map((r) => {
                    const clave = `${r.kind}-${r.id}`;
                    return (
                      <li key={clave} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }} onClick={() => agregarItemClick(r)}>
                        <label className="check-area" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="check-grande"
                            checked={seleccionBusqueda.has(clave)}
                            onChange={() => toggleSeleccionBusqueda(r)}
                          />
                        </label>
                        {r.kind === 'producto' && <Miniatura productoId={r.id} cantidadImagenes={r.cantidad_imagenes} tam={32} descripcion={r.descripcion} />}
                        <span style={{ flex: 1 }}>
                          {r.kind === 'producto' && r.codigo && <span className="muted">#{r.codigo} — </span>}{r.descripcion}
                          {r.oferta && <div style={{ fontSize: 11 }}><span className="badge-oferta">OFERTA</span> {r.oferta}</div>}
                        </span>
                        {r.kind === 'producto' && <span className="muted">{formatoMoneda(r.precio)} · stock {r.stock}</span>}
                        {r.kind === 'grupo' && <span className="muted">kit — {r.cantidad_productos} productos</span>}
                      </li>
                    );
                  })}
                </ul>
                {seleccionBusqueda.size > 0 && (
                  <button type="button" className="btn-secondary" style={{ marginTop: 6 }} onMouseDown={evitarPerderFoco} onClick={agregarSeleccionadosBusqueda}>
                    + Agregar {seleccionBusqueda.size} seleccionado{seleccionBusqueda.size === 1 ? '' : 's'}
                  </button>
                )}
              </>
            )}

            <table className="simple-table" style={{ marginTop: 16 }}>
              <thead>
                <tr><th /><th>Producto</th><th>Cant.</th><th>Subtotal</th><th /></tr>
              </thead>
              <tbody>
                {carrito.length === 0 && <tr><td colSpan={5} className="muted">Buscá un producto o kit para agregarlo</td></tr>}
                {carrito.map((l, idx) => (
                  <>
                    <tr key={idx}>
                      <td>
                        <label className="check-area"><input type="checkbox" className="check-grande" checked={lineasSeleccionadas.has(idx)} onChange={() => toggleLineaSeleccionada(idx)} /></label>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {l.kind === 'producto' && <Miniatura productoId={l.id} cantidadImagenes={productosPorId[l.id]?.cantidad_imagenes} tam={30} descripcion={l.descripcion} />}
                        <div>
                        {l.kind === 'producto' && l.codigo && <span className="muted">#{l.codigo} — </span>}
                        {l.descripcion}
                        {lineaEnOferta(l) && <>{' '}<span className="badge-oferta" title={textoOferta(productosPorId[l.id], labelMetodo, formatoMoneda) || 'Tiene productos en oferta'}>OFERTA</span></>}
                        {l.kind === 'grupo' && (
                          <>
                            {' '}<span className="muted" style={{ fontSize: 11 }}>(kit)</span>{' '}
                            <button type="button" className="btn-link" style={{ padding: 0, fontSize: 11 }} onClick={() => toggleExpandido(idx)}>
                              {expandido[idx] ? 'ocultar productos' : 'ver productos'}
                            </button>
                          </>
                        )}
                        </div>
                        </div>
                      </td>
                      <td>
                        <div className="cantidad-stepper">
                          <button type="button" tabIndex={-1} onClick={() => { actualizarCantidad(idx, String(Math.max(0.01, cantidadNum(l) - 1))); confirmarCantidad(idx); }}>−</button>
                          <input type="text" inputMode="decimal" value={l.cantidad} onChange={(e) => actualizarCantidad(idx, e.target.value)} onBlur={() => confirmarCantidad(idx)} />
                          <button type="button" tabIndex={-1} onClick={() => { actualizarCantidad(idx, String(cantidadNum(l) + 1)); confirmarCantidad(idx); }}>+</button>
                        </div>
                      </td>
                      <td>
                        {(() => {
                          // Subtotal ya con el descuento/recargo de la forma de pago (y el
                          // descuento propio de la línea); abajo, tachado, el de lista.
                          const lista = precioLinea(l) * cantidadNum(l);
                          const final = lista * (1 - (Number(l.descuentoPct) || 0) / 100) * (1 + ajustePct / 100);
                          const cambia = Math.abs(final - lista) >= 0.01;
                          return (
                            <div className="subtotal-linea">
                              <span className={`subtotal-final${cambia ? (final < lista ? ' baja' : ' sube') : ''}`}>{formatoMoneda(final)}</span>
                              {cambia && <span className="subtotal-lista">{formatoMoneda(lista)}</span>}
                              {Number(l.descuentoPct) !== 0 && <span className="subtotal-chip">{Number(l.descuentoPct) > 0 ? '−' : '+'}{Math.abs(Number(l.descuentoPct))}% este producto</span>}
                            </div>
                          );
                        })()}
                      </td>
                      <td><button type="button" onClick={() => quitarLinea(idx)} className="btn-link-danger">Quitar</button></td>
                    </tr>
                    {l.kind === 'grupo' && expandido[idx] && (
                      <tr key={`${idx}-detalle`}>
                        <td colSpan={5} style={{ background: 'var(--bg)', fontSize: 12 }}>
                          {l.modificado && (
                            <p className="muted" style={{ margin: '0 0 6px', fontSize: 11 }}>
                              Este kit se modificó para esta venta (se vende como productos sueltos, con estas cantidades).
                            </p>
                          )}
                          {l.componentes.map((c) => {
                            const clave = claveComponente(idx, c.producto_id);
                            const totalActual = redondearCantidad(c.cantidadPorGrupo * cantidadNum(l));
                            const textoActual = textoComponente[clave] ?? String(totalActual);
                            return (
                              <div key={c.producto_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '3px 0' }}>
                                <span style={{ flex: 1 }}>{c.descripcion}</span>
                                <div className="cantidad-stepper">
                                  <button type="button" tabIndex={-1} onClick={() => ajustarCantidadComponente(idx, c.producto_id, totalActual, -1)}>−</button>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={textoActual}
                                    onChange={(e) => cambiarCantidadComponente(idx, c.producto_id, e.target.value)}
                                    onBlur={() => confirmarCantidadComponente(idx, c.producto_id, totalActual)}
                                    title="Cantidad total para esta venta -- se multiplica sola si cambiás la cantidad de kits arriba"
                                  />
                                  <button type="button" tabIndex={-1} onClick={() => ajustarCantidadComponente(idx, c.producto_id, totalActual, 1)}>+</button>
                                </div>
                                <button type="button" className="btn-link-danger" style={{ fontSize: 11, padding: 0 }} onClick={() => quitarComponenteDeKit(idx, c.producto_id)}>
                                  Quitar del kit
                                </button>
                              </div>
                            );
                          })}
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>

            {lineasSeleccionadas.size > 0 && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  Aplicar descuento a {lineasSeleccionadas.size} línea{lineasSeleccionadas.size === 1 ? '' : 's'} seleccionada{lineasSeleccionadas.size === 1 ? '' : 's'}:
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="%"
                  value={descuentoLote}
                  onChange={(e) => setDescuentoLote(e.target.value)}
                  style={{ width: 70 }}
                />
                <button type="button" className="btn-secondary" onClick={aplicarDescuentoLote}>Aplicar</button>
              </div>
            )}

            {carrito.length > 0 && (
              <div className="resumen-totales">
                <div className="resumen-linea resumen-lista"><span>Precio de lista</span><span>{formatoMoneda(subtotalEstimado)}</span></div>
                {ajustePct !== 0 && (
                  <div className={`resumen-linea ${ajustePct < 0 ? 'descuento' : ''}`}>
                    <span>
                      {ajustePct < 0 ? 'Descuento' : 'Recargo'} {labelMetodo(metodoPago)}{esMetodoCredito(metodoPago) && cuotas > 1 ? ` en ${cuotas} cuotas sin interés` : ''} ({formatoPct(ajustePct)}){esTecnico ? ' · técnico' : ''}
                    </span>
                    <span>{montoAjuste >= 0 ? '+' : ''}{formatoMoneda(montoAjuste)}</span>
                  </div>
                )}
                <div className="resumen-linea total"><span>Total</span><span>{formatoMoneda(totalEstimado)}</span></div>
                <div style={{ marginTop: 10 }}>
                  <label className="muted" style={{ fontSize: 12 }}>Total final (dejalo vacío para usar el estimado)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder={totalEstimado}
                    value={totalManual}
                    onChange={(e) => setTotalManual(e.target.value)}
                    style={{ width: '100%', marginTop: 4 }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <div>
          <div className="panel">
            <h2>Cliente</h2>
            {clienteSeleccionado ? (
              <div className="cliente-chip">
                <div>
                  <span>{clienteSeleccionado.nombre} {clienteSeleccionado.apellido || ''}</span>
                  <div className="muted" style={{ fontSize: 12 }}>{clienteEsTecnico(clienteSeleccionado) ? 'Cliente técnico (con descuentos)' : 'Cliente sin descuentos'}</div>
                </div>
                <button type="button" onClick={() => setClienteSeleccionado(null)} className="btn-link-danger">Quitar</button>
              </div>
            ) : null}
            {clienteSeleccionado && !clienteEsTecnico(clienteSeleccionado) && (
              <label className="tilde-chico" title="Aplica el precio de técnico solo en esta venta">
                <input type="checkbox" checked={tecnicoManual} onChange={(e) => setTecnicoManual(e.target.checked)} />
                Aplicar precio técnico igual (solo esta venta)
              </label>
            )}
            {!clienteSeleccionado && (
              <>
                <input
                  className="buscador"
                  placeholder="Buscar cliente..."
                  value={busquedaCliente}
                  onChange={(e) => buscarClientes(e.target.value)}
                  onFocus={() => setClienteBuscadorEnfocado(true)}
                  onBlur={() => setTimeout(() => setClienteBuscadorEnfocado(false), 150)}
                />
                {resultadosCliente.length > 0 && (
                  <ul className="resultados-lista" onMouseDown={evitarPerderFoco}>
                    {resultadosCliente.map((c) => (
                      <li key={c.id} onClick={() => { setClienteSeleccionado(c); setBusquedaCliente(''); setClienteBuscadorEnfocado(false); }}>
                        {c.nombre} {c.apellido || ''}{c.nombre_negocio && <span className="muted"> · {c.nombre_negocio}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                <label className="tilde-chico" title="Aplica el precio de técnico sin tener que cargar un cliente">
                  <input type="checkbox" checked={tecnicoManual} onChange={(e) => setTecnicoManual(e.target.checked)} />
                  Precio técnico (sin cargar cliente)
                </label>
                {!mostrarNuevoCliente ? (
                  <button type="button" className="btn-link" onClick={() => setMostrarNuevoCliente(true)}>+ Cliente nuevo</button>
                ) : (
                  <div className="nuevo-cliente-form">
                    <input placeholder="Nombre completo" value={nuevoCliente.nombre} onChange={(e) => setNuevoCliente((n) => ({ ...n, nombre: e.target.value.toUpperCase() }))} />
                    <input placeholder="Teléfono" value={nuevoCliente.telefono} onChange={(e) => setNuevoCliente((n) => ({ ...n, telefono: e.target.value }))} />
                    <select value={nuevoCliente.es_tecnico ? 'si' : 'no'} onChange={(e) => setNuevoCliente((n) => ({ ...n, es_tecnico: e.target.value === 'si' }))}>
                      <option value="si">Cliente técnico (con descuentos)</option>
                      <option value="no">Cliente sin descuentos</option>
                    </select>
                    <div className="form-row">
                      <button type="button" onClick={crearClienteAlVuelo} className="btn-primary" disabled={guardandoClienteRapido}>
                        {guardandoClienteRapido ? 'Guardando...' : 'Guardar'}
                      </button>
                      <button type="button" onClick={() => setMostrarNuevoCliente(false)} className="btn-secondary">Cancelar</button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="panel" style={{ marginTop: 16 }}>
            <h2>Forma de pago</h2>
            <select value={metodoPago} onChange={(e) => { setMetodoPago(e.target.value); setCuotas(1); }} style={{ width: '100%' }}>
              {METODOS_PAGO.filter((m) => m.clave !== 'cuenta_corriente').map((m) => <option key={m.clave} value={m.clave}>{m.label}</option>)}
            </select>
            <label className="tilde-chico" style={{ marginTop: 8 }} title="El cliente la paga después: se suma a su cuenta corriente, con el precio de la forma de pago elegida arriba">
              <input type="checkbox" checked={enCuenta} onChange={(e) => setEnCuenta(e.target.checked)} />
              Dejar a cuenta corriente (la paga después)
            </label>
            {enCuenta && (
              <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
                {clienteSeleccionado
                  ? `No se cobra ahora: el total (con el precio de "${labelMetodo(metodoPago)}") se suma a la cuenta de ${clienteSeleccionado.nombre} ${clienteSeleccionado.apellido || ''}.`.trim()
                  : 'Elegí un cliente de la agenda: la venta se suma a su cuenta corriente.'}
              </p>
            )}
            {enCuenta && (
              <label className="campo" style={{ marginTop: 8 }}>
                <span>Nombre o descripción de esta venta (opcional)</span>
                <input type="text" maxLength={120} value={tituloCC} onChange={(e) => setTituloCC(e.target.value)} placeholder="Ej: repuestos para el negocio de Pérez" />
              </label>
            )}
            {esMetodoCredito(metodoPago) && (
              <label className="campo" style={{ marginTop: 10 }}>
                <span>Cuotas sin interés (el recargo ya está sumado al total)</span>
                <select value={cuotas} onChange={(e) => setCuotas(Number(e.target.value))} style={{ width: '100%' }}>
                  {opcionesCuotas(config).map((n) => <option key={n} value={n}>{n === 1 ? '1 pago' : `${n} cuotas sin interés`}</option>)}
                </select>
                {cuotas > 1 && (
                  <span className="muted" style={{ fontSize: 12 }}>
                    En el Point cargá {formatoMoneda(totalAcobrar)} y elegí {cuotas} cuotas: {cuotas} de {formatoMoneda(totalAcobrar / cuotas)}.
                  </span>
                )}
              </label>
            )}
            {metodoPago === 'efectivo' && (
              <>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Monto recibido (opcional, para calcular el vuelto)"
                  value={montoRecibido}
                  onChange={(e) => setMontoRecibido(e.target.value)}
                  style={{ width: '100%', marginTop: 10 }}
                />
                {vueltoEnVivo != null && (
                  <div
                    className={`resumen-linea ${vueltoEnVivo < 0 ? 'descuento' : ''}`}
                    style={{ marginTop: 8, fontWeight: 600 }}
                  >
                    <span>{vueltoEnVivo < 0 ? 'Falta' : 'Vuelto'}</span>
                    <span>{formatoMoneda(Math.abs(vueltoEnVivo))}</span>
                  </div>
                )}
              </>
            )}
            <textarea
              placeholder="Notas (opcional)"
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              style={{ width: '100%', marginTop: 10, minHeight: 60 }}
            />
            {carrito.some((l) => l.kind === 'grupo') && (
              <label className="tilde-chico" title="Si está tildado, en el comprobante sale debajo de cada kit lo que incluye">
                <input type="checkbox" checked={detalleKits} onChange={(e) => setDetalleKits(e.target.checked)} />
                Detalle de kits en comprobante
              </label>
            )}
            <h2 style={{ marginTop: 16 }}>Facturar</h2>
            <FacturacionForm clienteId={clienteSeleccionado?.id || null} onChange={setFacturacionVenta} compacto mostrarNoFacturar noFacturarPorDefecto config={config} />
            <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>
              {presupuestoYaFacturado
                ? `El presupuesto #${presupuestoCargado} ya está facturado. `
                : ''}
              Arranca en "No facturar" con cualquier forma de pago: si querés factura, elegí "A mí" o "A cliente" antes de confirmar.
            </p>
            {errorVenta && <p className="login-error">{errorVenta}</p>}
            <button
              type="button"
              onClick={() => (facturacionVenta.facturacion?.modo === 'no' ? confirmarVenta() : setRevisando(true))}
              disabled={carrito.length === 0 || guardando || !facturacionVenta.valido}
              className="btn-primary"
              style={{ width: '100%', marginTop: 14, padding: 12 }}
            >
              {facturacionVenta.facturacion?.modo === 'no'
                ? (guardando ? 'Guardando...' : 'Confirmar venta (sin factura)')
                : 'Revisar antes de facturar'}
            </button>
            {revisando && (
              <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !guardando) setRevisando(false); }}>
                <div className="modal-ventana modal-ventana-vertical" style={{ maxWidth: 460, padding: 16 }}>
                  <div className="modal-header">
                    <h2 style={{ fontSize: 17 }}>Revisá antes de emitir la factura</h2>
                    <button type="button" className="modal-cerrar" onClick={() => setRevisando(false)} disabled={guardando} aria-label="Cerrar">×</button>
                  </div>
                  <div className="modal-body">
                    <p className="muted" style={{ marginTop: 0 }}>
                      Una vez emitida, la factura no se puede modificar (solo anular con nota de crédito). Si algo está mal, volvé y corregilo.
                    </p>
                    <p style={{ margin: '4px 0' }}><strong>Cliente:</strong> {clienteSeleccionado ? `${clienteSeleccionado.nombre} ${clienteSeleccionado.apellido || ''}`.trim() : 'Consumidor final'}</p>
                    <p style={{ margin: '4px 0' }}><strong>Forma de pago:</strong> {labelMetodo(metodoPago)}{esMetodoCredito(metodoPago) && cuotas > 1 ? ` · ${cuotas} cuotas` : ''}{enCuenta ? ' · A CUENTA CORRIENTE (se cobra después)' : ''}</p>
                    <table className="tabla" style={{ width: '100%', marginTop: 10 }}>
                      <thead><tr><th>Producto</th><th style={{ textAlign: 'right' }}>Cant.</th><th style={{ textAlign: 'right' }}>Importe</th></tr></thead>
                      <tbody>
                        {carrito.map((l, i) => {
                          const imp = precioLinea(l) * cantidadNum(l) * (1 - (Number(l.descuentoPct) || 0) / 100);
                          return (
                            <tr key={i}>
                              <td>{l.descripcion}{Number(l.descuentoPct) ? ` (${Number(l.descuentoPct) > 0 ? '−' : '+'}${Math.abs(Number(l.descuentoPct))}%)` : ''}</td>
                              <td style={{ textAlign: 'right' }}>{cantidadNum(l)}</td>
                              <td style={{ textAlign: 'right' }}>{formatoMoneda(imp)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <div className="resumen-totales" style={{ marginTop: 10 }}>
                      {parseNumero(totalManual) == null && ajustePct !== 0 && (
                        <div className="resumen-linea"><span>{ajustePct < 0 ? 'DESCUENTO' : 'RECARGO'} {String(Math.abs(Number(ajustePct.toFixed(2)))).replace('.', ',')}%</span><span>{formatoMoneda(montoAjuste)}</span></div>
                      )}
                      <div className="resumen-linea total"><span>Total</span><span>{formatoMoneda(totalAcobrar)}</span></div>
                    </div>
                    <p className="muted" style={{ fontSize: 12 }}>
                      {facturacionVenta.facturacion?.modo === 'no' ? 'Sin factura.' : facturacionVenta.facturacion?.modo === 'cliente' ? 'Se factura con los datos fiscales cargados para el cliente.' : 'Se factura a nombre de tu negocio.'}
                    </p>
                    {errorVenta && <p className="login-error">{errorVenta}</p>}
                    <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                      <button type="button" className="btn-secondary" style={{ flex: 1 }} onClick={() => setRevisando(false)} disabled={guardando}>Volver y modificar</button>
                      <button type="button" className="btn-primary" style={{ flex: 1 }} onClick={confirmarVenta} disabled={guardando}>
                        {facturacionVenta.facturacion?.modo === 'no' ? (guardando ? 'Guardando...' : 'Confirmar venta') : (guardando ? 'Guardando y facturando...' : 'Confirmar y emitir factura')}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
            {!mostrarComoPresupuesto ? (
              <button
                type="button"
                className="btn-secondary"
                style={{ width: '100%', marginTop: 8 }}
                disabled={carrito.length === 0 || guardando}
                onClick={() => setMostrarComoPresupuesto(true)}
                title="El cliente no compra ahora: guardá esto como presupuesto (no descuenta stock ni factura)"
              >
                Guardar como presupuesto
              </button>
            ) : (
              <div className="factura-box" style={{ marginTop: 8 }}>
                <label className="campo" style={{ width: '100%' }}>
                  <span>Título del presupuesto (opcional)</span>
                  <input value={tituloPresupuesto} onChange={(e) => setTituloPresupuesto(e.target.value)} placeholder="Ej: COMPRESOR HELADERA" style={{ width: '100%' }} autoFocus />
                </label>
                <p className="muted" style={{ fontSize: 11, margin: '4px 0 8px' }}>Se guarda con estos productos, cliente y forma de pago. No descuenta stock ni factura. El carrito se vacía.</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn-primary" onClick={guardarComoPresupuesto} disabled={guardandoPresupuesto}>
                    {guardandoPresupuesto ? 'Guardando...' : 'Guardar presupuesto'}
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => setMostrarComoPresupuesto(false)}>Cancelar</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
