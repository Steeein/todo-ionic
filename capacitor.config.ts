import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'cl.ipss.todoionic',
  appName: 'Mis Eventos',
  webDir: 'www',
  plugins: {
    // Textos que acompañan a la solicitud de permiso de cámara/galería.
    Camera: {
      androidxExifInterfaceVersion: '1.3.7',
    },

    /**
     * Notificaciones push (Firebase Cloud Messaging).
     *
     * `presentationOptions` sólo afecta a iOS y dice qué hacer cuando llega un
     * aviso con la aplicación abierta. Se piden las tres: sin ellas, iOS no
     * muestra nada si el usuario ya está dentro, y el aviso de "tu evento
     * empieza en diez minutos" se pierde justo cuando la persona está mirando
     * el teléfono.
     *
     * Para que el registro funcione en un dispositivo hace falta el archivo
     * `android/app/google-services.json` del proyecto de Firebase. No se
     * incluye en el repositorio porque identifica a un proyecto concreto; el
     * README explica cómo generarlo.
     */
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },

    /**
     * Notificaciones locales: los recordatorios por proximidad.
     * `smallIcon` y `iconColor` son obligatorios en Android; sin ellos el
     * sistema dibuja un cuadrado gris en la barra de estado.
     */
    LocalNotifications: {
      smallIcon: 'ic_stat_icon_config_sample',
      iconColor: '#4338CA',
    },
  },
};

export default config;
