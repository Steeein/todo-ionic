import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterModule } from '@angular/router';
import { ModalController, ToastController } from '@ionic/angular/lazy';
import { vi } from 'vitest';

import { AccesibilidadService } from '../core/accesibilidad.service';
import { DatosEvento } from '../models/evento.model';
import { exito, fallo } from '../models/periferico.model';
import { CamaraService } from '../services/camara.service';
import { LugarService } from '../services/lugar.service';
import { PerfilService } from '../services/perfil.service';
import { UbicacionService } from '../services/ubicacion.service';
import { PREFERENCIAS_NOTIFICACION_INICIALES } from '../models/notificacion.model';
import { crearEvento, crearLugar, crearRecordatorio, crearUbicacion } from '../testing/fabricas';
import { ANTICIPACIONES, EventoFormularioComponent } from './evento-formulario.component';
import { EventosPageModule } from './eventos.module';

/**
 * Pruebas del formulario de eventos.
 *
 * El punto más delicado del formulario es el **manejo de las fechas**:
 * `ion-datetime` trabaja con texto local sin zona (`2026-03-15T19:00`), y
 * convertirlo con `toISOString()` sin cuidado desplaza el evento tantas horas
 * como tenga de desfase el país. Por eso hay pruebas específicas de la ida y
 * la vuelta.
 *
 * El otro punto es la validación: el botón se deshabilita **y además** se
 * explica el motivo. Deshabilitar sin explicar deja al usuario pulsando un
 * botón que no hace nada sin saber qué falta.
 */
describe('EventoFormularioComponent', () => {
  let componente: EventoFormularioComponent;
  let fixture: ComponentFixture<EventoFormularioComponent>;

  const modalCtrl = { dismiss: vi.fn().mockResolvedValue(true) };
  const camara = { capturar: vi.fn() };
  const ubicacion = { obtenerActual: vi.fn() };
  const lugares = { buscar: vi.fn(), describir: vi.fn() };
  const perfil = {
    preferencias: vi.fn(() => ({ ...PREFERENCIAS_NOTIFICACION_INICIALES })),
  };
  const accesibilidad = { anunciar: vi.fn() };

  const presentar = vi.fn().mockResolvedValue(undefined);
  const toastCtrl = { create: vi.fn() };

  /** Fecha local en el formato que usa `ion-datetime`. */
  function local(desplazamientoMs: number): string {
    const fecha = new Date(Date.now() + desplazamientoMs);
    const dos = (valor: number) => String(valor).padStart(2, '0');
    return (
      `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}` +
      `T${dos(fecha.getHours())}:${dos(fecha.getMinutes())}`
    );
  }

  /** Deja el formulario en un estado válido mínimo. */
  function rellenar(): void {
    componente.titulo = 'Defensa de título';
    componente.inicio = local(4 * 3_600_000);
    componente.fin = local(5 * 3_600_000);
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    perfil.preferencias.mockReturnValue({ ...PREFERENCIAS_NOTIFICACION_INICIALES });
    lugares.buscar.mockResolvedValue({ ok: true, mensaje: '1 resultado(s).', datos: [] });
    lugares.describir.mockResolvedValue({ ok: true, mensaje: 'ok', datos: 'Lord Cochrane, Santiago' });
    toastCtrl.create.mockResolvedValue({ present: presentar });

    await TestBed.configureTestingModule({
      imports: [EventosPageModule, RouterModule.forRoot([])],
      providers: [
        { provide: ModalController, useValue: modalCtrl },
        { provide: CamaraService, useValue: camara },
        { provide: UbicacionService, useValue: ubicacion },
        { provide: LugarService, useValue: lugares },
        { provide: PerfilService, useValue: perfil },
        { provide: AccesibilidadService, useValue: accesibilidad },
        { provide: ToastController, useValue: toastCtrl },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(EventoFormularioComponent);
    componente = fixture.componentInstance;
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('se crea', () => {
    fixture.detectChanges();
    expect(componente).toBeTruthy();
  });

  describe('valores iniciales', () => {
    it('un evento nuevo arranca en la próxima hora en punto', () => {
      fixture.detectChanges();

      expect(componente.inicio).toMatch(/T\d{2}:00$/);
      expect(Date.parse(componente.inicio)).toBeGreaterThan(Date.now());
    });

    it('un evento nuevo dura una hora', () => {
      fixture.detectChanges();

      expect(Date.parse(componente.fin) - Date.parse(componente.inicio)).toBe(3_600_000);
      expect(componente.duracion).toBe('1 hora');
    });

    it('un evento nuevo hereda las anticipaciones del perfil', () => {
      perfil.preferencias.mockReturnValue({
        ...PREFERENCIAS_NOTIFICACION_INICIALES,
        minutosPorOmision: [120, 15],
      });

      fixture.detectChanges();

      expect(componente.minutosRecordatorio).toEqual([120, 15]);
    });

    it('al editar carga los datos del evento', () => {
      componente.evento = crearEvento({
        titulo: 'Taller',
        descripcion: 'Notas',
        etiquetas: ['estudio'],
        asistentes: ['claudio@ipss.cl'],
        lugar: crearLugar(),
        recordatorios: [crearRecordatorio({ minutosAntes: 30 })],
      });

      fixture.detectChanges();

      expect(componente.editando).toBe(true);
      expect(componente.titulo).toBe('Taller');
      expect(componente.etiquetas).toEqual(['estudio']);
      expect(componente.asistentes).toEqual(['claudio@ipss.cl']);
      expect(componente.minutosRecordatorio).toEqual([30]);
    });

    it('al editar la hora se muestra en local, no en UTC', () => {
      // Si se mostrara en UTC, el usuario vería su evento desplazado tantas
      // horas como tenga de desfase su país.
      const inicio = new Date(2026, 2, 15, 19, 30);
      componente.evento = crearEvento({ inicio: inicio.toISOString() });

      fixture.detectChanges();

      expect(componente.inicio).toBe('2026-03-15T19:30');
    });

    it('el catálogo de anticipaciones llega hasta una semana', () => {
      expect(ANTICIPACIONES.map((item) => item.minutos)).toEqual([0, 10, 30, 60, 180, 1440, 10080]);
    });
  });

  describe('validación', () => {
    beforeEach(() => fixture.detectChanges());

    it('un título corto impide guardar y lo explica', () => {
      componente.titulo = 'ab';

      expect(componente.valido).toBe(false);
      expect(componente.problema).toContain('3 caracteres');
    });

    it('sin fecha de inicio no se puede guardar', () => {
      componente.titulo = 'Defensa de título';
      componente.inicio = '';

      expect(componente.problema).toContain('cuándo comienza');
    });

    it('un fin anterior al inicio se explica', () => {
      componente.titulo = 'Defensa de título';
      componente.inicio = local(5 * 3_600_000);
      componente.fin = local(4 * 3_600_000);

      expect(componente.problema).toContain('terminar antes de comenzar');
    });

    it('un evento de todo el día no exige hora de fin', () => {
      componente.titulo = 'Feriado';
      componente.inicio = local(86_400_000);
      componente.fin = local(0);
      componente.todoElDia = true;

      expect(componente.valido).toBe(true);
      expect(componente.duracion).toBe('Todo el día');
    });

    it('un formulario completo es válido y no tiene problema que explicar', () => {
      rellenar();

      expect(componente.valido).toBe(true);
      expect(componente.problema).toBe('');
    });

    it('intentar guardar un formulario inválido anuncia el motivo con urgencia', async () => {
      componente.titulo = 'ab';

      await componente.guardar();

      expect(modalCtrl.dismiss).not.toHaveBeenCalled();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith(componente.problema, true);
    });

    it('expresa la duración en horas y minutos', () => {
      componente.inicio = local(3_600_000);
      componente.fin = local(3_600_000 + 90 * 60_000);

      expect(componente.duracion).toBe('1 h 30 min');
    });

    it('una duración imposible se muestra como raya', () => {
      componente.inicio = local(3_600_000);
      componente.fin = 'no es una fecha';

      expect(componente.duracion).toBe('—');
    });
  });

  describe('lugar', () => {
    beforeEach(() => fixture.detectChanges());

    it('busca contra la API y anuncia cuántos encontró', async () => {
      lugares.buscar.mockResolvedValue({
        ok: true,
        mensaje: '1 resultado(s).',
        datos: [
          {
            nombre: 'Instituto Profesional San Sebastián',
            direccion: 'Lord Cochrane 325, Santiago',
            latitud: -33.447487,
            longitud: -70.673676,
            categoria: 'university',
          },
        ],
      });
      componente.consultaLugar = 'san sebastián';

      await componente.buscarLugar();

      expect(componente.sugerencias).toHaveLength(1);
      expect(accesibilidad.anunciar).toHaveBeenCalledWith('1 lugares encontrados.');
    });

    it('avisa cuando la búsqueda no prospera', async () => {
      lugares.buscar.mockResolvedValue({
        ok: false,
        mensaje: 'Escribe al menos tres letras.',
        datos: [],
      });

      await componente.buscarLugar();

      expect(accesibilidad.anunciar).toHaveBeenCalledWith('Escribe al menos tres letras.', false);
    });

    it('no lanza dos búsquedas a la vez', async () => {
      let liberar: (valor: unknown) => void = () => undefined;
      lugares.buscar.mockReturnValue(new Promise((cumplir) => (liberar = cumplir)));

      const primera = componente.buscarLugar();
      await componente.buscarLugar();
      liberar({ ok: true, mensaje: '', datos: [] });
      await primera;

      expect(lugares.buscar).toHaveBeenCalledTimes(1);
    });

    it('elegir una sugerencia la convierte en el lugar del evento', () => {
      componente.elegirLugar({
        nombre: 'Sala 204',
        direccion: 'Lord Cochrane 325',
        latitud: -33.447487,
        longitud: -70.673676,
        categoria: 'university',
      });

      expect(componente.lugar).toMatchObject({
        nombre: 'Sala 204',
        direccion: 'Lord Cochrane 325',
        detalle: 'university',
      });
      expect(componente.lugar?.coordenadas?.latitud).toBe(-33.447487);
      // La lista se limpia: ya cumplió su función.
      expect(componente.sugerencias).toEqual([]);
      expect(componente.consultaLugar).toBe('');
    });

    it('usa el GPS y describe el punto con la API', async () => {
      ubicacion.obtenerActual.mockResolvedValue(exito(crearUbicacion(), 120));

      await componente.usarMiUbicacion();

      expect(componente.lugar?.nombre).toBe('Lord Cochrane, Santiago');
      expect(componente.lugar?.coordenadas).not.toBeNull();
    });

    it('registra la ubicación aunque la descripción falle', async () => {
      // La coordenada ya es útil por sí sola, y la red puede no estar.
      ubicacion.obtenerActual.mockResolvedValue(exito(crearUbicacion(), 120));
      lugares.describir.mockResolvedValue({ ok: false, mensaje: 'Sin red', datos: null });

      await componente.usarMiUbicacion();

      expect(componente.lugar?.nombre).toBe('Mi ubicación actual');
      expect(componente.lugar?.coordenadas).not.toBeNull();
    });

    it('avisa si el GPS falla y no inventa un lugar', async () => {
      ubicacion.obtenerActual.mockResolvedValue(
        fallo('permiso-denegado', 'Sin permiso de ubicación.', 50),
      );

      await componente.usarMiUbicacion();

      expect(componente.lugar).toBeNull();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith('Sin permiso de ubicación.', false);
    });

    it('quitar el lugar lo deja vacío', () => {
      componente.lugar = crearLugar();

      componente.quitarLugar();

      expect(componente.lugar).toBeNull();
    });
  });

  describe('foto', () => {
    beforeEach(() => fixture.detectChanges());

    it('adjunta la foto capturada y lo anuncia', async () => {
      camara.capturar.mockResolvedValue(
        exito({ src: 'data:image/jpeg;base64,xx', formato: 'jpeg', capturadaEn: '' }, 100),
      );

      await componente.capturarFoto('camara');

      expect(componente.foto).not.toBeNull();
      expect(accesibilidad.anunciar).toHaveBeenCalledWith('Imagen adjuntada al evento.');
    });

    it('cancelar la cámara no molesta al usuario con un aviso', () => {
      camara.capturar.mockResolvedValue(fallo('cancelado', 'Se canceló la captura.', 10));

      return componente.capturarFoto('galeria').then(() => {
        expect(componente.foto).toBeNull();
        expect(accesibilidad.anunciar).not.toHaveBeenCalled();
      });
    });

    it('avisa cuando falta el permiso de la cámara', async () => {
      camara.capturar.mockResolvedValue(
        fallo('permiso-denegado', 'Sin permiso de cámara.', 10),
      );

      await componente.capturarFoto('camara');

      expect(accesibilidad.anunciar).toHaveBeenCalledWith('Sin permiso de cámara.', false);
    });

    it('no captura dos veces a la vez', async () => {
      let liberar: (valor: unknown) => void = () => undefined;
      camara.capturar.mockReturnValue(new Promise((cumplir) => (liberar = cumplir)));

      const primera = componente.capturarFoto('camara');
      await componente.capturarFoto('camara');
      liberar(fallo('cancelado', '', 1));
      await primera;

      expect(camara.capturar).toHaveBeenCalledTimes(1);
    });

    it('quitar la foto la elimina del formulario', () => {
      componente.foto = { src: 'data:image/jpeg;base64,xx', formato: 'jpeg', capturadaEn: '' };

      componente.quitarFoto();

      expect(componente.foto).toBeNull();
    });
  });

  describe('etiquetas y asistentes', () => {
    beforeEach(() => fixture.detectChanges());

    it('agrega una etiqueta y limpia el campo', () => {
      componente.nuevaEtiqueta = '  titulación  ';

      componente.agregarEtiqueta();

      expect(componente.etiquetas).toEqual(['titulación']);
      expect(componente.nuevaEtiqueta).toBe('');
    });

    it('no agrega una etiqueta repetida', () => {
      componente.etiquetas = ['taller'];
      componente.nuevaEtiqueta = 'taller';

      componente.agregarEtiqueta();

      expect(componente.etiquetas).toEqual(['taller']);
    });

    it('ignora una etiqueta vacía', () => {
      componente.nuevaEtiqueta = '   ';

      componente.agregarEtiqueta();

      expect(componente.etiquetas).toEqual([]);
    });

    it('no pasa de seis etiquetas', () => {
      componente.etiquetas = ['a', 'b', 'c', 'd', 'e', 'f'];
      componente.nuevaEtiqueta = 'g';

      componente.agregarEtiqueta();

      expect(componente.etiquetas).toHaveLength(6);
    });

    it('quita una etiqueta', () => {
      componente.etiquetas = ['taller', 'estudio'];

      componente.quitarEtiqueta('taller');

      expect(componente.etiquetas).toEqual(['estudio']);
    });

    it('agrega un asistente normalizando el correo', () => {
      componente.nuevoAsistente = '  Claudio@IPSS.cl ';

      componente.agregarAsistente();

      expect(componente.asistentes).toEqual(['claudio@ipss.cl']);
    });

    it('rechaza un correo inválido y lo dice', async () => {
      componente.nuevoAsistente = 'sin-arroba';

      componente.agregarAsistente();
      // El aviso sale sin esperarse (`void this.avisar(...)`), así que hay que
      // ceder el turno antes de comprobarlo.
      await Promise.resolve();
      await Promise.resolve();

      expect(componente.asistentes).toEqual([]);
      expect(accesibilidad.anunciar).toHaveBeenCalledWith('Escribe un correo válido.', false);
    });

    it('no repite un asistente', () => {
      componente.asistentes = ['claudio@ipss.cl'];
      componente.nuevoAsistente = 'claudio@ipss.cl';

      componente.agregarAsistente();

      expect(componente.asistentes).toHaveLength(1);
    });

    it('quita un asistente', () => {
      componente.asistentes = ['claudio@ipss.cl', 'diego@ipss.cl'];

      componente.quitarAsistente('claudio@ipss.cl');

      expect(componente.asistentes).toEqual(['diego@ipss.cl']);
    });
  });

  describe('cierre', () => {
    beforeEach(() => fixture.detectChanges());

    it('devuelve los datos y el rol guardar', async () => {
      rellenar();
      componente.minutosRecordatorio = [10, 60];

      await componente.guardar();

      const [datos, rol] = modalCtrl.dismiss.mock.calls[0] as [DatosEvento, string];
      expect(rol).toBe('guardar');
      expect(datos.titulo).toBe('Defensa de título');
      // Ordenadas de mayor a menor, como las espera el servicio.
      expect(datos.minutosRecordatorio).toEqual([60, 10]);
    });

    it('convierte la hora local a ISO sin desplazar el evento', async () => {
      rellenar();
      const esperado = new Date(componente.inicio).toISOString();

      await componente.guardar();

      const [datos] = modalCtrl.dismiss.mock.calls[0] as [DatosEvento];
      expect(datos.inicio).toBe(esperado);
    });

    it('un evento de todo el día termina a las 23:59 locales', async () => {
      rellenar();
      componente.todoElDia = true;

      await componente.guardar();

      const [datos] = modalCtrl.dismiss.mock.calls[0] as [DatosEvento];
      const fin = new Date(datos.fin);
      expect(fin.getHours()).toBe(23);
      expect(fin.getMinutes()).toBe(59);
    });

    it('cancelar cierra sin devolver datos', async () => {
      await componente.cancelar();

      expect(modalCtrl.dismiss).toHaveBeenCalledWith(null, 'cancelar');
    });
  });
});
