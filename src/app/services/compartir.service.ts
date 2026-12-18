import { Injectable, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';

import { RegistroService } from '../core/registro.service';
import { Evento } from '../models/evento.model';

/** Red a la que se puede mandar un evento desde la aplicación. */
export type RedSocial = 'whatsapp' | 'telegram' | 'x' | 'facebook' | 'correo';

export interface ResultadoCompartir {
  ok: boolean;
  mensaje: string;
  /** Por dónde salió: hoja nativa, hoja del navegador, red concreta o portapapeles. */
  via: 'nativa' | 'navegador' | 'red' | 'portapapeles' | 'ninguna';
}

/** Datos de cada red, para dibujar los botones sin repetirlos en la plantilla. */
export const REDES: { id: RedSocial; nombre: string; icono: string }[] = [
  { id: 'whatsapp', nombre: 'WhatsApp', icono: 'logo-whatsapp' },
  { id: 'telegram', nombre: 'Telegram', icono: 'paper-plane-outline' },
  { id: 'x', nombre: 'X', icono: 'logo-twitter' },
  { id: 'facebook', nombre: 'Facebook', icono: 'logo-facebook' },
  { id: 'correo', nombre: 'Correo', icono: 'mail-outline' },
];

/**
 * Compartir eventos en redes sociales.
 *
 * El enunciado pide "la capacidad de compartir eventos en redes sociales
 * directamente desde la aplicación". Hay tres caminos y se intentan en este
 * orden, porque de mejor a peor es exactamente ése:
 *
 *  1. **La hoja nativa de compartir** (`@capacitor/share`). Es la correcta en
 *     un teléfono: muestra las aplicaciones que el usuario de verdad tiene
 *     instaladas, respeta sus preferencias del sistema y no obliga a la
 *     aplicación a conocer ninguna red.
 *  2. **`navigator.share`** en el navegador, cuando existe. Hace lo mismo en
 *     Android con Chrome y en Safari.
 *  3. **Un enlace de intención por red** (`wa.me`, `t.me`, `x.com/intent`…),
 *     que es lo que queda en un navegador de escritorio. Se abre con
 *     `noopener` para que la pestaña destino no pueda tocar la nuestra.
 *
 * Y, si nada de eso está disponible, se copia el texto al portapapeles y se le
 * dice al usuario. Quedarse callado sería lo peor: el usuario pulsa un botón
 * que aparentemente no hace nada.
 *
 * **Qué se comparte y qué no.** El texto lleva título, fecha y lugar. No lleva
 * la fotografía ni las coordenadas exactas, por la misma razón por la que la
 * Unidad 3 decidió no enviarlas al servicio remoto: son los datos más
 * sensibles que guarda la aplicación, y compartir un evento no debería
 * implicar revelar dónde estaba el usuario con precisión de metros.
 */
@Injectable({ providedIn: 'root' })
export class CompartirService {
  private readonly registro = inject(RegistroService);

  /** `true` si hay alguna hoja de compartir disponible. */
  hojaDisponible(): boolean {
    try {
      if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Share')) {
        return true;
      }
    } catch {
      // Sin Capacitor se evalúa el navegador.
    }
    return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  }

  /**
   * Texto con el que se comparte un evento.
   *
   * Público porque la pantalla lo muestra en la vista previa antes de
   * compartir —el usuario tiene derecho a ver qué va a salir de su teléfono— y
   * porque las pruebas comprueban que no contenga coordenadas.
   */
  textoDe(evento: Evento): string {
    const lineas = [`📅 ${evento.titulo}`, this.cuandoLegible(evento)];

    if (evento.lugar?.nombre || evento.lugar?.direccion) {
      lineas.push(`📍 ${[evento.lugar.nombre, evento.lugar.direccion].filter(Boolean).join(', ')}`);
    }
    if (evento.descripcion) {
      // Se recorta: un mensaje largo se trunca igual en la mayoría de las redes.
      lineas.push(
        evento.descripcion.length > 180
          ? `${evento.descripcion.slice(0, 177)}…`
          : evento.descripcion,
      );
    }
    lineas.push('Compartido desde Mis Eventos');

    return lineas.join('\n');
  }

  /** Abre la hoja de compartir del sistema con los datos del evento. */
  async compartir(evento: Evento): Promise<ResultadoCompartir> {
    const texto = this.textoDe(evento);

    try {
      if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Share')) {
        await Share.share({
          title: evento.titulo,
          text: texto,
          dialogTitle: 'Compartir evento',
        });
        this.registro.info('Compartir', 'Evento compartido por la hoja nativa', {
          eventoId: evento.id,
        });
        return { ok: true, mensaje: 'Evento compartido.', via: 'nativa' };
      }
    } catch (error) {
      // Cancelar la hoja llega como error en algunos dispositivos; no es un
      // fallo que deba alarmar al usuario.
      const detalle = error instanceof Error ? error.message : String(error);
      if (/cancel/i.test(detalle)) {
        return { ok: false, mensaje: 'Se canceló al compartir.', via: 'nativa' };
      }
      this.registro.aviso('Compartir', 'La hoja nativa falló; se intenta el navegador', { detalle });
    }

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: evento.titulo, text: texto });
        return { ok: true, mensaje: 'Evento compartido.', via: 'navegador' };
      }
    } catch (error) {
      const detalle = error instanceof Error ? error.message : String(error);
      if (/abort/i.test(detalle)) {
        return { ok: false, mensaje: 'Se canceló al compartir.', via: 'navegador' };
      }
    }

    return this.copiar(texto);
  }

  /**
   * Enlace de intención de una red concreta.
   *
   * Todos son HTTPS y todos llevan el texto codificado con
   * `encodeURIComponent`: sin eso, un título con `&` o `#` corta el mensaje en
   * el punto equivocado.
   */
  enlaceDe(red: RedSocial, evento: Evento): string {
    const texto = encodeURIComponent(this.textoDe(evento));
    const titulo = encodeURIComponent(evento.titulo);

    switch (red) {
      case 'whatsapp':
        return `https://wa.me/?text=${texto}`;
      case 'telegram':
        return `https://t.me/share/url?url=&text=${texto}`;
      case 'x':
        return `https://x.com/intent/post?text=${texto}`;
      case 'facebook':
        // Facebook sólo acepta una URL; se comparte la de la aplicación y el
        // título queda como cita.
        return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent('https://ionicframework.com')}&quote=${titulo}`;
      case 'correo':
        return `mailto:?subject=${titulo}&body=${texto}`;
    }
  }

  /** Abre la red indicada en una pestaña nueva, sin acceso a la nuestra. */
  async compartirEn(red: RedSocial, evento: Evento): Promise<ResultadoCompartir> {
    const enlace = this.enlaceDe(red, evento);
    try {
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(enlace, '_blank', 'noopener,noreferrer');
        this.registro.info('Compartir', 'Evento compartido en una red', {
          eventoId: evento.id,
          red,
        });
        return { ok: true, mensaje: `Se abrió ${red}.`, via: 'red' };
      }
    } catch (error) {
      this.registro.aviso('Compartir', 'No se pudo abrir la red', {
        red,
        detalle: error instanceof Error ? error.message : String(error),
      });
    }
    return this.copiar(this.textoDe(evento));
  }

  /** Copia el texto al portapapeles como último recurso. */
  async copiar(texto: string): Promise<ResultadoCompartir> {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(texto);
        return {
          ok: true,
          mensaje: 'Se copió el evento al portapapeles.',
          via: 'portapapeles',
        };
      }
    } catch {
      // Algunos navegadores exigen que la pestaña esté enfocada.
    }

    return {
      ok: false,
      mensaje: 'Este dispositivo no permite compartir desde la aplicación.',
      via: 'ninguna',
    };
  }

  /** Fecha y hora del evento en palabras, para el mensaje. */
  private cuandoLegible(evento: Evento): string {
    const inicio = new Date(evento.inicio);
    if (evento.todoElDia) {
      return `🕒 ${inicio.toLocaleDateString('es-CL', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      })} (todo el día)`;
    }
    return `🕒 ${inicio.toLocaleString('es-CL', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  }
}
