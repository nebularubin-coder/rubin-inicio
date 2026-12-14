// Cálculo puro, sin pantalla ni base de datos.
(function (raiz) {
  const MONEDAS = ['ARS', 'USD', 'EUR', 'MXN'];

  // cotizaciones: cuántas unidades de cada moneda equivalen a 1 USD.
  function convertir(importe, de, a, cotizaciones) {
    if (de === a) return importe;
    const tasa = (m) => {
      if (m === 'USD') return 1;
      const t = Number(cotizaciones[m]);
      if (!(t > 0)) throw new Error('Falta la cotización de ' + m);
      return t;
    };
    return (importe / tasa(de)) * tasa(a);
  }

  // unidades: por cuántas veces se suma cada valor fijo.
  function aplicar(importe, operaciones, moneda, cotizaciones, unidades) {
    return operaciones.reduce((total, op) => {
      const v = Number(op.valor) || 0;
      if (op.tipo === 'porcentaje') return total * (1 + v / 100);
      if (op.tipo === 'fijo') return total + convertir(v, op.moneda, moneda, cotizaciones) * unidades;
      if (op.tipo === 'comision') {
        if (v >= 100) throw new Error('La comisión tiene que ser menor a 100%');
        return total / (1 - v / 100);
      }
      throw new Error('Operación desconocida: ' + op.tipo);
    }, importe);
  }

  const redondear = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

  function calcular(d) {
    const cot = Object.assign({}, d.cotizaciones);
    for (const [m, t] of Object.entries(d.proveedor.cotizaciones || {})) {
      if (Number(t) > 0) cot[m] = Number(t);
    }
    const cantidad = Math.max(1, Math.floor(Number(d.cantidad) || 1));
    const ingresado = Number(d.precio) || 0;
    const totalIngresado = d.precioEsTotal ? ingresado : ingresado * cantidad;

    let libro = 0;
    if (ingresado > 0) {
      libro = convertir(totalIngresado, d.monedaEntrada, d.monedaSalida, cot);
      libro = aplicar(libro, d.proveedor.opsLibro.concat(d.opsExtra || []), d.monedaSalida, cot, cantidad);
      if (d.noAutor) libro *= 1 + (Number(d.porcentajeNoAutor) || 0) / 100;
    }

    const gratis = d.proveedor.envioGratis;
    const envioGratis = Boolean(gratis && gratis.activo && gratis.desde > 0 && cantidad >= gratis.desde);

    let envio = 0;
    const envioIngresado = d.envio === '' || d.envio == null ? null : Number(d.envio);
    if (envioIngresado !== null && !envioGratis) {
      envio = convertir(envioIngresado, d.monedaEntrada, d.monedaSalida, cot);
      envio = aplicar(envio, d.proveedor.opsEnvio, d.monedaSalida, cot, 1);
    }

    libro = redondear(libro);
    envio = redondear(envio);
    return { cantidad, envioGratis, libro, porEjemplar: redondear(libro / cantidad), envio, total: redondear(libro + envio) };
  }

  // Acepta "1.500,50", "1500.50" y "1.500" (mil quinientos).
  function leerNumero(texto) {
    let s = String(texto == null ? '' : texto).replace(/[^\d.,-]/g, '');
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    const n = Number(s);
    return s !== '' && Number.isFinite(n) && n >= 0 ? n : null;
  }

  // Movimientos de un libro, en orden. La compra unitaria más alta manda; una corrección
  // de costo (cantidad 0) la reemplaza y desde ahí vuelven a contar las compras nuevas.
  function costoUnitario(movimientos) {
    return movimientos.reduce((costo, m) => {
      if (m.anulado || m.costo_total == null) return costo;
      if (m.cantidad === 0) return Number(m.costo_total);
      return m.cantidad > 0 ? Math.max(costo, Number(m.costo_total) / m.cantidad) : costo;
    }, 0);
  }

  const api = { MONEDAS, convertir, aplicar, calcular, leerNumero, costoUnitario };
  if (typeof module !== 'undefined') module.exports = api;
  else raiz.Calculo = api;
})(this);
