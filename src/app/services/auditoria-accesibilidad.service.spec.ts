import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import {
  AuditoriaAccesibilidadService,
  luminancia,
  razonDeContraste,
} from './auditoria-accesibilidad.service';
import { PARES_DE_COLOR } from '../accesibilidad/accesibilidad.page';
import { silenciarConsola } from '../testing/consola';

vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/share', () => import('../testing/plugins').then((m) => m.compartirPlugin()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

/**
 * Pruebas de la auditoría de accesibilidad.
 *
 * Son pruebas de una herramienta de pruebas, así que lo primero es demostrar
 * que la herramienta no miente: cada comprobación se ejecuta dos veces, sobre
 * un fragmento que cumple y sobre otro que no. Una auditoría que aprueba
 * siempre es peor que no tener auditoría, porque da una seguridad falsa.
 *
 * El bloque de contraste cumple además una función de regresión: recalcula las
 * razones que el tema declara en `variables.scss`, de modo que cambiar un color
 * de la paleta por uno que no contraste rompe la suite antes de llegar al
 * usuario.
 */
describe('AuditoriaAccesibilidadService (auditoría WCAG)', () => {
  let restaurarConsola: () => void;
  let servicio: AuditoriaAccesibilidadService;

  /** Construye un fragmento aislado para analizar sin tocar el documento. */
  function fragmento(html: string): HTMLElement {
    const contenedor = document.createElement('div');
    contenedor.innerHTML = html;
    return contenedor;
  }

  /** Devuelve una comprobación concreta del informe, por su identificador. */
  function comprobacion(raiz: ParentNode, id: string) {
    const informe = servicio.ejecutar(raiz, 'prueba');
    const encontrada = informe.comprobaciones.find((item) => item.id === id);
    if (!encontrada) {
      throw new Error(`La auditoría no incluye la comprobación "${id}"`);
    }
    return encontrada;
  }

  let idiomaPrevio: string;
  let tituloPrevio: string;

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(AuditoriaAccesibilidadService);

    // Dos comprobaciones —idioma y título— miran el documento entero, no el
    // fragmento que se les pasa, porque los criterios 3.1.1 y 2.4.2 son de
    // documento. jsdom arranca sin `lang` ni `<title>`, así que aquí se
    // reproduce lo que `index.html` declara de verdad; de lo contrario el
    // informe suspendería por una carencia del entorno de pruebas y no de la
    // aplicación.
    idiomaPrevio = document.documentElement.getAttribute('lang') ?? '';
    tituloPrevio = document.title;
    document.documentElement.setAttribute('lang', 'es');
    document.title = 'Mis Eventos';
  });

  afterEach(() => {
    if (idiomaPrevio) {
      document.documentElement.setAttribute('lang', idiomaPrevio);
    } else {
      document.documentElement.removeAttribute('lang');
    }
    document.title = tituloPrevio;
    restaurarConsola();
  });

  describe('luminancia y contraste', () => {
    it('el negro tiene luminancia 0 y el blanco 1', () => {
      expect(luminancia('#000000')).toBe(0);
      expect(luminancia('#ffffff')).toBe(1);
    });

    it('acepta el formato corto de tres dígitos', () => {
      expect(luminancia('#fff')).toBe(luminancia('#ffffff'));
    });

    it('acepta el formato rgb()', () => {
      expect(luminancia('rgb(255, 255, 255)')).toBe(1);
    });

    it('devuelve null ante un color que no entiende', () => {
      expect(luminancia('azul marino')).toBeNull();
      expect(razonDeContraste('azul marino', '#fff')).toBeNull();
    });

    it('blanco contra negro da el máximo de 21:1', () => {
      expect(razonDeContraste('#ffffff', '#000000')).toBe(21);
    });

    it('un color contra sí mismo da 1:1', () => {
      expect(razonDeContraste('#4338ca', '#4338ca')).toBe(1);
    });

    it('el orden de los colores no cambia el resultado', () => {
      expect(razonDeContraste('#4338ca', '#ffffff')).toBe(
        razonDeContraste('#ffffff', '#4338ca'),
      );
    });
  });

  describe('paleta del tema (WCAG 1.4.3)', () => {
    // Este bucle es la red de seguridad del diseño visual: los mismos colores
    // que están en `variables.scss` se vuelven a medir en cada ejecución.
    for (const par of PARES_DE_COLOR) {
      it(`${par.nombre} cumple el mínimo de ${par.minimo}:1`, () => {
        const razon = razonDeContraste(par.frente, par.fondo);
        expect(razon).not.toBeNull();
        expect(razon as number).toBeGreaterThanOrEqual(par.minimo);
      });
    }

    it('el texto principal alcanza además el nivel AAA (7:1)', () => {
      // Se declara aparte porque es una promesa más fuerte que la del resto de
      // la paleta y conviene que se rompa con un mensaje propio.
      expect(razonDeContraste('#1b1b2a', '#f6f6fb') as number).toBeGreaterThanOrEqual(7);
    });

    it('el modo de alto contraste supera con holgura el nivel AAA', () => {
      expect(razonDeContraste('#ffffff', '#1a237e') as number).toBeGreaterThanOrEqual(7);
    });
  });

  describe('texto alternativo de las imágenes (1.1.1)', () => {
    it('aprueba cuando todas tienen alt', () => {
      const raiz = fragmento('<img src="a.png" alt="Un gato"><img src="b.png" alt="">');
      expect(comprobacion(raiz, 'imagenes-alt').estado).toBe('aprobada');
    });

    it('falla cuando falta el atributo', () => {
      const raiz = fragmento('<img src="a.png" alt="Un gato"><img src="b.png">');
      const resultado = comprobacion(raiz, 'imagenes-alt');

      expect(resultado.estado).toBe('fallida');
      expect(resultado.incumplimientos).toBe(1);
    });

    it('un alt vacío es correcto: marca la imagen como decorativa', () => {
      const raiz = fragmento('<img src="adorno.svg" alt="">');
      expect(comprobacion(raiz, 'imagenes-alt').estado).toBe('aprobada');
    });

    it('no aplica cuando no hay imágenes', () => {
      expect(comprobacion(fragmento('<p>Texto</p>'), 'imagenes-alt').estado).toBe('no-aplicable');
    });
  });

  describe('nombre accesible de los controles (4.1.2)', () => {
    it('acepta un botón con texto', () => {
      const raiz = fragmento('<button>Guardar</button>');
      expect(comprobacion(raiz, 'controles-nombre').estado).toBe('aprobada');
    });

    it('acepta un botón de sólo icono con aria-label', () => {
      const raiz = fragmento('<button aria-label="Cerrar"><i class="icono"></i></button>');
      expect(comprobacion(raiz, 'controles-nombre').estado).toBe('aprobada');
    });

    it('rechaza un botón de sólo icono sin nombre', () => {
      const raiz = fragmento('<button><i class="icono"></i></button>');
      expect(comprobacion(raiz, 'controles-nombre').estado).toBe('fallida');
    });

    it('resuelve aria-labelledby contra el documento', () => {
      const etiqueta = document.createElement('span');
      etiqueta.id = 'rotulo-de-prueba';
      etiqueta.textContent = 'Eliminar evento';
      document.body.appendChild(etiqueta);

      const boton = document.createElement('button');
      boton.setAttribute('aria-labelledby', 'rotulo-de-prueba');
      document.body.appendChild(boton);

      expect(servicio.nombreAccesible(boton)).toBe('Eliminar evento');

      etiqueta.remove();
      boton.remove();
    });

    it('prefiere aria-label sobre el texto visible', () => {
      const raiz = fragmento('<button aria-label="Cerrar la ventana">X</button>');
      expect(servicio.nombreAccesible(raiz.querySelector('button')!)).toBe('Cerrar la ventana');
    });

    it('usa title como último recurso', () => {
      const raiz = fragmento('<button title="Ayuda"></button>');
      expect(servicio.nombreAccesible(raiz.querySelector('button')!)).toBe('Ayuda');
    });

    it('acepta un campo etiquetado con <label for>', () => {
      const raiz = fragmento('<label for="buscar">Buscar</label><input id="buscar" type="search">');
      expect(servicio.nombreAccesible(raiz.querySelector('input')!)).toBe('Buscar');
      expect(comprobacion(raiz, 'controles-nombre').estado).toBe('aprobada');
    });

    it('acepta un campo envuelto en su <label>', () => {
      const raiz = fragmento('<label>Buscar <input type="search"></label>');
      expect(servicio.nombreAccesible(raiz.querySelector('input')!)).toBe('Buscar');
    });

    it('acepta el nombre que el componente delega a su shadow DOM', () => {
      // `ion-menu-button` y otros componentes de Ionic trasladan el
      // `aria-label` de la plantilla al <button> interno y lo borran del
      // host. Mirar sólo el host hacía que la auditoría denunciara un botón
      // perfectamente etiquetado.
      const raiz = fragmento('<div></div>');
      const host = raiz.querySelector('div')!;
      const sombra = host.attachShadow({ mode: 'open' });
      sombra.innerHTML = '<button aria-label="Abrir el menú de navegación"></button>';

      expect(servicio.nombreAccesible(host)).toBe('Abrir el menú de navegación');
    });

    it('un shadow DOM sin nombre sigue siendo un incumplimiento', () => {
      const raiz = fragmento('<div></div>');
      const host = raiz.querySelector('div')!;
      host.attachShadow({ mode: 'open' }).innerHTML = '<button></button>';

      expect(servicio.nombreAccesible(host)).toBeNull();
    });

    it('un placeholder no cuenta como nombre', () => {
      // Desaparece al escribir y muchos lectores no lo anuncian: por eso
      // queda deliberadamente fuera del cálculo.
      const raiz = fragmento('<input type="text" placeholder="Tu nombre">');
      expect(servicio.nombreAccesible(raiz.querySelector('input')!)).toBeNull();
    });
  });

  describe('texto de los enlaces (2.4.4)', () => {
    it('aprueba un enlace descriptivo', () => {
      const raiz = fragmento('<a href="/eventos">Ver mis eventos</a>');
      expect(comprobacion(raiz, 'enlaces-texto').estado).toBe('aprobada');
    });

    it('rechaza "clic aquí"', () => {
      const raiz = fragmento('<a href="/eventos">clic aquí</a>');
      expect(comprobacion(raiz, 'enlaces-texto').estado).toBe('fallida');
    });

    it('rechaza un enlace sin texto', () => {
      const raiz = fragmento('<a href="/eventos"></a>');
      expect(comprobacion(raiz, 'enlaces-texto').estado).toBe('fallida');
    });
  });

  describe('etiquetas de los campos (1.3.1)', () => {
    it('acepta un label asociado por for', () => {
      const raiz = fragmento('<label for="correo">Correo</label><input id="correo" type="email">');
      expect(comprobacion(raiz, 'campos-etiqueta').estado).toBe('aprobada');
    });

    it('acepta un campo envuelto en su label', () => {
      const raiz = fragmento('<label>Correo <input type="email"></label>');
      expect(comprobacion(raiz, 'campos-etiqueta').estado).toBe('aprobada');
    });

    it('acepta el atributo label de los componentes de Ionic', () => {
      const raiz = fragmento('<ion-input label="Título del evento"></ion-input>');
      expect(comprobacion(raiz, 'campos-etiqueta').estado).toBe('aprobada');
    });

    it('rechaza un campo con sólo placeholder', () => {
      const raiz = fragmento('<input type="text" placeholder="Título">');
      expect(comprobacion(raiz, 'campos-etiqueta').estado).toBe('fallida');
    });
  });

  describe('jerarquía de encabezados (1.3.1)', () => {
    it('aprueba una jerarquía que no salta niveles', () => {
      const raiz = fragmento('<h1>A</h1><h2>B</h2><h3>C</h3><h2>D</h2>');
      expect(comprobacion(raiz, 'encabezados').estado).toBe('aprobada');
    });

    it('falla cuando salta de h1 a h3', () => {
      const raiz = fragmento('<h1>A</h1><h3>B</h3>');
      const resultado = comprobacion(raiz, 'encabezados');

      expect(resultado.estado).toBe('fallida');
      expect(resultado.detalle).toContain('h1 → h3');
    });

    it('bajar varios niveles de golpe sí está permitido', () => {
      const raiz = fragmento('<h1>A</h1><h2>B</h2><h3>C</h3><h1>D</h1>');
      expect(comprobacion(raiz, 'encabezados').estado).toBe('aprobada');
    });
  });

  describe('punto de salto (2.4.1)', () => {
    it('aprueba cuando hay enlace de salto y región principal', () => {
      const raiz = fragmento(
        '<a class="salto-contenido" href="#principal">Saltar al contenido</a><main id="principal"></main>',
      );
      expect(comprobacion(raiz, 'salto-contenido').estado).toBe('aprobada');
    });

    it('falla cuando falta el enlace de salto', () => {
      const raiz = fragmento('<main id="principal"></main>');
      const resultado = comprobacion(raiz, 'salto-contenido');

      expect(resultado.estado).toBe('fallida');
      expect(resultado.detalle).toContain('Saltar al contenido');
    });

    it('falla cuando faltan las dos cosas', () => {
      expect(comprobacion(fragmento('<p>Hola</p>'), 'salto-contenido').incumplimientos).toBe(2);
    });
  });

  describe('orden de tabulación (2.1.1)', () => {
    it('acepta tabindex="0" y tabindex="-1"', () => {
      const raiz = fragmento('<div tabindex="0">A</div><div tabindex="-1">B</div>');
      expect(comprobacion(raiz, 'orden-tabulacion').estado).toBe('aprobada');
    });

    it('rechaza un tabindex positivo', () => {
      const raiz = fragmento('<div tabindex="3">A</div>');
      expect(comprobacion(raiz, 'orden-tabulacion').estado).toBe('fallida');
    });
  });

  describe('región de estado (4.1.3)', () => {
    it('aprueba con una región aria-live', () => {
      const raiz = fragmento('<div aria-live="polite"></div>');
      expect(comprobacion(raiz, 'region-estado').estado).toBe('aprobada');
    });

    it('aprueba con role="status"', () => {
      const raiz = fragmento('<div role="status"></div>');
      expect(comprobacion(raiz, 'region-estado').estado).toBe('aprobada');
    });

    it('falla cuando no hay ninguna', () => {
      expect(comprobacion(fragmento('<p>Hola</p>'), 'region-estado').estado).toBe('fallida');
    });
  });

  describe('criterios de documento', () => {
    it('aprueba cuando el documento declara su idioma (3.1.1)', () => {
      expect(comprobacion(fragmento('<p>Hola</p>'), 'idioma').estado).toBe('aprobada');
    });

    it('falla cuando falta el atributo lang', () => {
      document.documentElement.removeAttribute('lang');
      expect(comprobacion(fragmento('<p>Hola</p>'), 'idioma').estado).toBe('fallida');
    });

    it('aprueba cuando hay un título descriptivo (2.4.2)', () => {
      expect(comprobacion(fragmento('<p>Hola</p>'), 'titulo').estado).toBe('aprobada');
    });

    it('falla cuando el título está vacío', () => {
      document.title = '';
      expect(comprobacion(fragmento('<p>Hola</p>'), 'titulo').estado).toBe('fallida');
    });
  });

  describe('informe completo', () => {
    it('una pantalla correcta llega al 100 % de cumplimiento', () => {
      const raiz = fragmento(`
        <a class="salto-contenido" href="#principal">Saltar al contenido</a>
        <main id="principal">
          <h1>Mis eventos</h1>
          <h2>Próximos</h2>
          <img src="mapa.png" alt="Mapa del lugar">
          <label for="buscar">Buscar</label>
          <input id="buscar" type="search">
          <button>Guardar</button>
          <a href="/calendario">Ir al calendario</a>
          <div aria-live="polite"></div>
        </main>
      `);

      const informe = servicio.ejecutar(raiz, 'pantalla correcta');

      expect(informe.fallidas).toBe(0);
      expect(informe.cumplimiento).toBe(100);
    });

    it('las comprobaciones no aplicables no bajan el cumplimiento', () => {
      const raiz = fragmento(`
        <a class="salto-contenido" href="#principal">Saltar al contenido</a>
        <main id="principal"><h1>Sólo un título</h1><div role="status"></div></main>
      `);

      const informe = servicio.ejecutar(raiz, 'pantalla mínima');

      expect(informe.noAplicables).toBeGreaterThan(0);
      expect(informe.cumplimiento).toBe(100);
    });

    it('una pantalla con fallos baja del 100 %', () => {
      const raiz = fragmento('<img src="a.png"><button></button>');
      expect(servicio.ejecutar(raiz, 'pantalla con fallos').cumplimiento).toBeLessThan(100);
    });

    it('el informe identifica la pantalla y el momento', () => {
      const informe = servicio.ejecutar(fragmento('<p>Hola</p>'), 'Eventos');

      expect(informe.pantalla).toBe('Eventos');
      expect(Number.isFinite(Date.parse(informe.generadoEn))).toBe(true);
    });

    it('cada comprobación cita un criterio WCAG numerado', () => {
      const informe = servicio.ejecutar(fragmento('<p>Hola</p>'), 'Eventos');

      for (const item of informe.comprobaciones) {
        expect(item.criterio.codigo).toMatch(/^\d+\.\d+\.\d+$/);
        expect(['A', 'AA', 'AAA']).toContain(item.criterio.nivel);
      }
    });

    it('exporta un texto legible con el cumplimiento y los criterios', () => {
      const informe = servicio.ejecutar(fragmento('<img src="a.png">'), 'Eventos');
      const texto = servicio.exportar(informe);

      expect(texto).toContain('Auditoría de accesibilidad — Eventos');
      expect(texto).toContain('Cumplimiento:');
      expect(texto).toContain('WCAG 1.1.1');
    });

    it('sólo muestra tres ejemplos de cada fallo', () => {
      const raiz = fragmento('<img src="1.png"><img src="2.png"><img src="3.png"><img src="4.png"><img src="5.png">');
      const resultado = comprobacion(raiz, 'imagenes-alt');

      expect(resultado.incumplimientos).toBe(5);
      expect(resultado.detalle).toContain('y 2 más');
    });
  });
});
