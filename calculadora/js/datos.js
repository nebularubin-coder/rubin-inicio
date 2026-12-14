// Lee y guarda: en Supabase si está configurado, si no en este navegador (modo prueba).
(function () {
  const supa = window.SUPABASE || {};
  const enLinea = Boolean(supa.url && supa.clavePublica);

  function crearRemoto() {
    // Mismas opciones que el timer: en el mismo sitio comparten la sesión.
    const sb = window.supabase.createClient(supa.url, supa.clavePublica, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
    });

    const revisar = ({ data, error }) => {
      if (error) throw new Error(error.message || 'No se pudo conectar con la base');
      return data;
    };
    const llamar = async (funcion, datos) => revisar(await sb.rpc(funcion, datos));

    // Supabase entrega hasta 1000 filas por pedido.
    async function todas(tabla, orden) {
      const filas = [];
      for (let desde = 0; ; desde += 1000) {
        let consulta = sb.from(tabla).select('*');
        for (const columna of orden) consulta = consulta.order(columna);
        const tanda = revisar(await consulta.range(desde, desde + 999));
        filas.push(...tanda);
        if (tanda.length < 1000) return filas;
      }
    }

    return {
      async sesion() {
        const { session } = revisar(await sb.auth.getSession());
        if (!session) return null;
        const { data, error } = await sb.from('calc_usuarios').select('editor').eq('user_id', session.user.id);
        if (error) throw new Error('No se pudo verificar tu acceso: ' + error.message);
        return { email: session.user.email, editor: Boolean(data[0]?.editor), sinAcceso: !data.length };
      },
      async ingresar(email, password) {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw new Error('No se pudo ingresar. Revisá el correo y la contraseña.');
      },
      async salir() { revisar(await sb.auth.signOut({ scope: 'local' })); },
      async leer() {
        const [config, libros, movimientos] = await Promise.all([
          todas('calc_configuracion', ['id']),
          todas('calc_libros', ['titulo', 'id']),
          todas('calc_movimientos', ['id']),
        ]);
        if (!config.length) throw new Error('La base no tiene configuración cargada');
        return { config: config[0].datos, libros, movimientos };
      },
      guardarConfig: (config) => llamar('calc_guardar_config', { p_datos: config }),
      registrarMovimiento: (m) => llamar('calc_registrar_movimiento', {
        p_proveedor: m.proveedor_id, p_titulo: m.titulo, p_deposito: m.deposito,
        p_cantidad: m.cantidad, p_costo_total: m.costo_total,
      }),
      anularMovimiento: (id) => llamar('calc_anular_movimiento', { p_id: id }),
      eliminarLibro: (id) => llamar('calc_eliminar_libro', { p_libro: id }),
      renombrarDeposito: (viejo, nuevo) => llamar('calc_renombrar_deposito', { p_viejo: viejo, p_nuevo: nuevo }),
      editarLibro: (e) => llamar('calc_editar_libro', {
        p_proveedor: e.proveedor_id, p_libro: e.libro_id, p_titulo: e.titulo,
        p_costo: e.costo, p_cantidades: e.cantidades,
      }),
    };
  }

  // ---------- Modo prueba: sin base, todo queda en este navegador ----------
  function crearLocal() {
    const LLAVE = 'calculadora-prueba';
    const inicial = () => ({
      config: window.DATOS_INICIALES?.config || { cotizaciones: {}, porcentajeNoAutor: 0, depositos: [], proveedores: [] },
      libros: [], movimientos: [],
    });
    const abrir = () => JSON.parse(localStorage.getItem(LLAVE)) || inicial();
    const cerrar = (d) => localStorage.setItem(LLAVE, JSON.stringify(d));
    const ultimoId = (d) => d.movimientos.reduce((mayor, x) => Math.max(mayor, x.id), 0);
    const stockEn = (d, libroId, proveedorId, deposito, sinId) => d.movimientos
      .filter((x) => !x.anulado && x.id !== sinId && x.libro_id === libroId && x.proveedor_id === proveedorId && x.deposito === deposito)
      .reduce((s, x) => s + x.cantidad, 0);
    const anotar = (d, datos) => d.movimientos.push({
      id: ultimoId(d) + 1, creado: new Date().toISOString(), anulado: false, ...datos,
    });

    return {
      async sesion() { return { editor: true }; },
      async leer() { return abrir(); },
      async guardarConfig(config) {
        const d = abrir(); d.config = config; cerrar(d);
      },
      async registrarMovimiento(m) {
        const d = abrir();
        let libro = d.libros.find((l) => !l.eliminado && l.titulo.toLowerCase() === m.titulo.toLowerCase());
        if (!libro) {
          if (m.cantidad < 0) throw new Error('Ese libro no está en stock');
          libro = { id: crypto.randomUUID(), titulo: m.titulo };
          d.libros.push(libro);
        }
        const hay = stockEn(d, libro.id, m.proveedor_id, m.deposito);
        if (hay + m.cantidad < 0) throw new Error('En ese depósito hay ' + hay);
        anotar(d, {
          proveedor_id: m.proveedor_id, libro_id: libro.id, deposito: m.deposito,
          cantidad: m.cantidad, costo_total: m.costo_total,
        });
        cerrar(d);
      },
      async anularMovimiento(id) {
        const d = abrir();
        const mov = d.movimientos.find((x) => x.id === id);
        if (stockEn(d, mov.libro_id, mov.proveedor_id, mov.deposito, id) < 0) {
          throw new Error('No se puede anular: el stock quedaría negativo');
        }
        mov.anulado = true;
        cerrar(d);
      },
      async eliminarLibro(id) {
        const d = abrir();
        d.libros.find((l) => l.id === id).eliminado = new Date().toISOString();
        cerrar(d);
      },
      async renombrarDeposito(viejo, nuevo) {
        const d = abrir();
        d.config.depositos = d.config.depositos.map((x) => (x === viejo ? nuevo : x));
        for (const m of d.movimientos) if (m.deposito === viejo) m.deposito = nuevo;
        cerrar(d);
      },
      async editarLibro(e) {
        const d = abrir();
        const libro = d.libros.find((l) => l.id === e.libro_id);
        if (d.libros.some((l) => l !== libro && !l.eliminado && l.titulo.toLowerCase() === e.titulo.toLowerCase())) {
          throw new Error('Ya hay un libro con ese título');
        }
        libro.titulo = e.titulo;
        const base = { proveedor_id: e.proveedor_id, libro_id: libro.id };
        for (const [deposito, nueva] of Object.entries(e.cantidades)) {
          const hay = stockEn(d, libro.id, e.proveedor_id, deposito);
          if (nueva !== hay) anotar(d, { ...base, deposito, cantidad: nueva - hay, costo_total: null });
        }
        if (e.costo !== null) anotar(d, { ...base, deposito: '', cantidad: 0, costo_total: e.costo });
        cerrar(d);
      },
    };
  }

  window.Datos = Object.assign({ enLinea }, enLinea ? crearRemoto() : crearLocal());
})();
