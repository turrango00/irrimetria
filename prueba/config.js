/* Configuración de la app. Es el único archivo que hace falta tocar para
   conectar el servidor, sumar instaladores o cambiar umbrales. */
self.APP_CONFIG = {
  version: '0.5.0-prueba',

  // VERSIÓN DE PRUEBA: guarda en una base local aparte y marca los envíos como PRUEBA.
  modoPrueba: true,
  dbName: 'irrisur-telemetria-prueba',

  // URL /exec de la implementación del Apps Script (ver README).
  // Vacía = la app funciona igual, pero los trabajos quedan en el celular.
  appsScriptUrl: 'https://script.google.com/macros/s/AKfycbz5nb5LY-GPZV_cO7t_C71fRiKpHis4O36Ahx9T8RXSSZq8OBMd13mi0Fy2CNeJyyEB/exec',

  // Instaladores: el link de cada uno es index.html?op=<clave>
  operarios: {
    dario: 'Darío',
    andres: 'Andrés',
    ian: 'Ian',
    juandiego: 'Juan Diego',
    eduardoh: 'Eduardo H.',
    luciano: 'Luciano',
    alejo: 'Alejo',
    pitimarsico: 'Piti Marsico',
    antonio: 'Antonio',
    juanherrera: 'Juan Herrera',
    leodonofrio: 'Leo Donofrio'
  },

  tiposTrabajo: [
    { id: 'instalacion', label: 'Instalación', icon: 'wrench' },
    { id: 'activacion', label: 'Activación', icon: 'power' },
    { id: 'configuracion', label: 'Configuración', icon: 'sliders-horizontal' },
    { id: 'otro', label: 'Otro', icon: 'ellipsis' }
  ],

  dispositivos: [
    { id: 'IL', label: 'Icon Link' },
    { id: 'CVP', label: 'Commander VP', tablero: true },
    { id: 'FC', label: 'Field Commander', tablero: true },
    { id: 'AT', label: 'Aqua Trac' },
    { id: 'CL', label: 'Crop Link' },
    { id: 'WS', label: 'Weather Station' },
    { id: 'OTRO', label: 'Otro' }
  ],

  // Modelos de tablero conocidos (se pueden sumar también desde el Sheet, pestaña Config).
  tableros: ['CAMS', 'Select2'],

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
