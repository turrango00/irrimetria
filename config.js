/* Configuración de la app. Es el único archivo que hace falta tocar para
   conectar el servidor, sumar instaladores o cambiar umbrales. */
self.APP_CONFIG = {
  version: '0.1.0-beta',

  // URL /exec de la implementación del Apps Script (ver README).
  // Vacía = la app funciona igual, pero los trabajos quedan en el celular.
  appsScriptUrl: '',

  // Instaladores: el link de cada uno es index.html?op=<clave>
  operarios: {
    dario: 'Darío'
    // juan: 'Juan', pedro: 'Pedro'
  },

  tiposTrabajo: [
    { id: 'instalacion', label: 'Instalación', icon: 'wrench' },
    { id: 'activacion', label: 'Activación', icon: 'power' },
    { id: 'configuracion', label: 'Configuración', icon: 'sliders-horizontal' },
    { id: 'otro', label: 'Otro', icon: 'ellipsis' }
  ],

  dispositivos: [
    { id: 'FC', label: 'Field Commander', tablero: true },
    { id: 'CVP', label: 'Commander VP', tablero: true },
    { id: 'IL', label: 'Icon Link' },
    { id: 'CL', label: 'Crop Link' },
    { id: 'AT', label: 'Aqua Trac' },
    { id: 'WS', label: 'Estación meteorológica' },
    { id: 'OTRO', label: 'Otro' }
  ],

  // Modelos de tablero conocidos (se pueden sumar también desde el Sheet, pestaña Config).
  tableros: ['CAMS'],

  gps: {
    buena: 5,            // m: verde
    regular: 20,         // m: a partir de acá, rojo
    toleranciaEstabilizacion: 8, // m: lecturas aceptadas durante el promedio
    estabilizacionMs: 12000,     // duración del promedio una vez en verde
    lecturasMinimas: 5,
    lecturasDescartadasAlInicio: 2
  },

  // Rangos de distancia razonables desde el centro del pivote (m)
  distancias: {
    voladizo: [30, 1200],
    calle: [10, 3000]
  }
};
