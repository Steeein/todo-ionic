import { Injectable, inject } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { BehaviorSubject, Observable } from 'rxjs';

import { RegistroService } from './registro.service';
import {
  PREFERENCIAS_ACCESIBILIDAD_INICIALES,
  PreferenciasAccesibilidad,
} from '../models/accesibilidad.model';

/**
 * Ajustes de accesibilidad y anuncios para lectores de pantalla.
 *
 * ## Por qué estas preferencias no van en la bodega cifrada
 *
 * El resto de los datos del usuario se guardan cifrados y separados por
 * cuenta. Estos no, y la razón es de accesibilidad y no de descuido: **tienen
 * que aplicarse antes de iniciar sesión**. Una persona que necesita el texto
 * al 180 % lo necesita también para leer el formulario de acceso, y las claves
 * de cifrado sólo existen después de escribir la contraseña. Además no son
 * datos personales: describen cómo se dibuja la interfaz, no qué hace el
 * usuario con ella.
 *
 * ## Cómo se aplican
 *
 * Mediante clases en `<html>` y una variable CSS. Ni un solo estilo en línea y
 * ni un `querySelector` recorriendo la pantalla: el navegador vuelve a
 * calcular la hoja de estilos una vez y listo. Eso hace que el cambio sea
 * instantáneo incluso en un teléfono modesto, y que funcione igual en las
 * pantallas que se carguen después.
 *
 * ## Anuncios
 *
 * `anunciar()` escribe en una región `aria-live="polite"` fuera de pantalla.
 * Es la forma estándar de contarle a un lector de pantalla algo que cambió sin
 * que el foco se mueva: cuando el usuario guarda un evento, NVDA o TalkBack
 * leen "Evento guardado" y el usuario sigue donde estaba. Sin esto, los avisos
 * de la aplicación —que son *toasts* visuales— simplemente no existen para
 * quien no ve la pantalla, y eso es un incumplimiento del criterio WCAG 4.1.3.
 */
@Injectable({ providedIn: 'root' })
export class AccesibilidadService {
  static readonly CLAVE = 'accesibilidad';
  static readonly ID_REGION = 'anuncios-accesibilidad';

  private readonly registro = inject(RegistroService);

  private readonly _preferencias = new BehaviorSubject<PreferenciasAccesibilidad>({
    ...PREFERENCIAS_ACCESIBILIDAD_INICIALES,
  });

  readonly preferencias$: Observable<PreferenciasAccesibilidad> =
    this._preferencias.asObservable();

  private region: HTMLElement | null = null;

  /**
   * Lee las preferencias guardadas y las aplica.
   *
   * Si no hay nada guardado, se parte de lo que el sistema operativo ya
   * declara: alguien que activó "reducir movimiento" en los ajustes de su
   * teléfono no debería tener que volver a activarlo aquí.
   */
  async inicializar(): Promise<PreferenciasAccesibilidad> {
    let preferencias: PreferenciasAccesibilidad = {
      ...PREFERENCIAS_ACCESIBILIDAD_INICIALES,
      menosMovimiento: this.sistemaPrefiereMenosMovimiento(),
      altoContraste: this.sistemaPrefiereMasContraste(),
    };

    try {
      const { value } = await Preferences.get({ key: AccesibilidadService.CLAVE });
      if (value) {
        const crudo: unknown = JSON.parse(value);
        if (crudo && typeof crudo === 'object') {
          preferencias = this.normalizar({ ...preferencias, ...(crudo as object) });
        }
      }
    } catch {
      // Sin preferencias guardadas se usan las del sistema. No es un error.
    }

    this._preferencias.next(preferencias);
    this.aplicar(preferencias);

    // La región de anuncios se crea ya, al arrancar, y no con el primer
    // mensaje. Un lector de pantalla sólo lee los cambios de una región que
    // ya estaba en el documento cuando él empezó a observar: si se creara
    // junto con el primer aviso, ese primer aviso —que suele ser el más
    // importante— pasaría en silencio. La auditoría de la propia aplicación
    // fue la que destapó la omisión.
    this.obtenerRegion();

    return preferencias;
  }

  preferencias(): PreferenciasAccesibilidad {
    return this._preferencias.value;
  }

  /** Cambia una o varias preferencias, las aplica y las guarda. */
  async guardar(cambios: Partial<PreferenciasAccesibilidad>): Promise<PreferenciasAccesibilidad> {
    const nuevas = this.normalizar({ ...this._preferencias.value, ...cambios });
    this._preferencias.next(nuevas);
    this.aplicar(nuevas);

    try {
      await Preferences.set({
        key: AccesibilidadService.CLAVE,
        value: JSON.stringify(nuevas),
      });
    } catch (error) {
      this.registro.aviso('Accesibilidad', 'No se pudieron guardar las preferencias', {
        detalle: error instanceof Error ? error.message : String(error),
      });
    }

    this.registro.info('Accesibilidad', 'Preferencias aplicadas', {
      escalaTexto: nuevas.escalaTexto,
      altoContraste: nuevas.altoContraste,
      menosMovimiento: nuevas.menosMovimiento,
    });
    return nuevas;
  }

  /** Vuelve a los valores iniciales. */
  async restablecer(): Promise<PreferenciasAccesibilidad> {
    return this.guardar({ ...PREFERENCIAS_ACCESIBILIDAD_INICIALES });
  }

  /**
   * Aplica las preferencias al documento.
   *
   * Pública porque la pantalla de accesibilidad la usa para la vista previa:
   * el usuario ve el efecto mientras mueve el control, antes de guardar.
   */
  aplicar(preferencias: PreferenciasAccesibilidad): void {
    if (typeof document === 'undefined') {
      return;
    }

    const raiz = document.documentElement;
    raiz.style.setProperty('--escala-texto', String(preferencias.escalaTexto));
    raiz.classList.toggle('alto-contraste', preferencias.altoContraste);
    raiz.classList.toggle('menos-movimiento', preferencias.menosMovimiento);
    raiz.classList.toggle('subrayar-enlaces', preferencias.subrayarEnlaces);

    // El idioma del documento es lo que decide con qué voz y con qué reglas de
    // pronunciación lee un lector de pantalla. Sin él, un lector configurado en
    // inglés lee el español como si fuera inglés (WCAG 3.1.1).
    if (!raiz.getAttribute('lang')) {
      raiz.setAttribute('lang', 'es');
    }
  }

  /**
   * Anuncia un mensaje a los lectores de pantalla.
   *
   * @param urgente `true` usa `aria-live="assertive"`, que interrumpe la
   *   lectura en curso. Se reserva para errores: interrumpir a alguien para
   *   decirle "guardado" es exactamente el abuso que hace que los usuarios
   *   desactiven los anuncios.
   */
  anunciar(mensaje: string, urgente = false): void {
    if (!this._preferencias.value.anunciosDeVoz || typeof document === 'undefined') {
      return;
    }

    const region = this.obtenerRegion();
    if (!region) {
      return;
    }

    region.setAttribute('aria-live', urgente ? 'assertive' : 'polite');

    // Un lector de pantalla sólo anuncia lo que *cambia*. Si se escribe dos
    // veces el mismo texto, la segunda pasa en silencio. Vaciar la región y
    // volver a escribir en el siguiente ciclo fuerza el cambio.
    region.textContent = '';
    setTimeout(() => {
      region.textContent = mensaje;
    }, 50);
  }

  /** Clases activas en el documento, para comprobarlo desde las pruebas. */
  clasesActivas(): string[] {
    if (typeof document === 'undefined') {
      return [];
    }
    return [...document.documentElement.classList];
  }

  // --- Internos -----------------------------------------------------------

  private obtenerRegion(): HTMLElement | null {
    if (this.region?.isConnected) {
      return this.region;
    }

    const existente = document.getElementById(AccesibilidadService.ID_REGION);
    if (existente) {
      this.region = existente;
      return existente;
    }

    const region = document.createElement('div');
    region.id = AccesibilidadService.ID_REGION;
    region.className = 'solo-lectores';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    // `aria-atomic` hace que el lector lea el mensaje completo y no sólo la
    // parte que cambió, que con frases cortas suena a palabras sueltas.
    region.setAttribute('aria-atomic', 'true');
    document.body.appendChild(region);

    this.region = region;
    return region;
  }

  private normalizar(preferencias: PreferenciasAccesibilidad): PreferenciasAccesibilidad {
    const escala = Number(preferencias.escalaTexto);
    return {
      // Entre 1 y 2: WCAG 1.4.4 exige que la interfaz aguante el 200 %.
      escalaTexto: Number.isFinite(escala) ? Math.min(2, Math.max(1, escala)) : 1,
      altoContraste: preferencias.altoContraste === true,
      menosMovimiento: preferencias.menosMovimiento === true,
      subrayarEnlaces: preferencias.subrayarEnlaces === true,
      anunciosDeVoz: preferencias.anunciosDeVoz !== false,
    };
  }

  private sistemaPrefiereMenosMovimiento(): boolean {
    try {
      return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    } catch {
      return false;
    }
  }

  private sistemaPrefiereMasContraste(): boolean {
    try {
      return window.matchMedia?.('(prefers-contrast: more)').matches === true;
    } catch {
      return false;
    }
  }
}
