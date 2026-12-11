import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ApiService } from './api.service';
import { environment } from '../../environments/environment';
import { silenciarConsola } from '../testing/consola';

/**
 * Pruebas del cliente HTTP.
 *
 * Se usa `HttpTestingController`, que intercepta las peticiones sin abrir
 * ninguna conexión: así las pruebas corren sin red, de forma determinista, y
 * permiten reproducir a voluntad los escenarios que en el emulador sólo
 * aparecen por azar (servidor caído, respuesta malformada, red cortada).
 */
describe('ApiService (servicio web)', () => {
  let restaurarConsola: () => void;
  let servicio: ApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    restaurarConsola = silenciarConsola();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    servicio = TestBed.inject(ApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    restaurarConsola();
  });

  describe('transporte seguro', () => {
    it('acepta el origen HTTPS configurado', () => {
      expect(servicio.origenEsSeguro()).toBe(true);
      expect(environment.api.url.startsWith('https://')).toBe(true);
    });

    it('rechaza un origen sin cifrar', () => {
      expect(servicio.origenEsSeguro('http://api.ejemplo.cl')).toBe(false);
    });

    it('permite localhost, que es el servidor de desarrollo', () => {
      expect(servicio.origenEsSeguro('http://localhost:3000')).toBe(true);
      expect(servicio.origenEsSeguro('http://127.0.0.1:3000')).toBe(true);
    });
  });

  describe('importación de tareas', () => {
    it('pide la lista con el límite indicado y devuelve los datos', async () => {
      const promesa = servicio.listarRemotas(3);

      const peticion = http.expectOne(`${environment.api.url}/todos?_limit=3`);
      expect(peticion.request.method).toBe('GET');
      peticion.flush([
        { id: 1, title: 'Primera', completed: false },
        { id: 2, title: 'Segunda', completed: true },
      ]);

      const respuesta = await promesa;
      expect(respuesta.ok).toBe(true);
      expect(respuesta.datos).toHaveLength(2);
      expect(respuesta.datos?.[0].title).toBe('Primera');
    });

    it('descarta los registros remotos mal formados en vez de propagarlos', async () => {
      const promesa = servicio.listarRemotas(3);

      http.expectOne(`${environment.api.url}/todos?_limit=3`).flush([
        { id: 1, title: 'Válida', completed: false },
        { id: 2, completed: true },
        { id: 3, title: '   ', completed: false },
        null,
      ]);

      const respuesta = await promesa;
      expect(respuesta.datos).toHaveLength(1);
    });

    it('informa formato inesperado cuando la respuesta no es una lista', async () => {
      const promesa = servicio.listarRemotas(3);

      http.expectOne(`${environment.api.url}/todos?_limit=3`).flush({ mensaje: 'no es lista' });

      const respuesta = await promesa;
      expect(respuesta.ok).toBe(false);
      expect(respuesta.codigo).toBe('respuesta-invalida');
    });
  });

  describe('envío de tareas', () => {
    it('crea una tarea con POST', async () => {
      const promesa = servicio.crearRemota({ title: 'Nueva', completed: false });

      const peticion = http.expectOne(`${environment.api.url}/todos`);
      expect(peticion.request.method).toBe('POST');
      expect(peticion.request.body).toEqual({ title: 'Nueva', completed: false });
      peticion.flush({ id: 201, title: 'Nueva', completed: false });

      expect((await promesa).datos?.id).toBe(201);
    });

    it('actualiza con PUT y escapa el identificador en la ruta', async () => {
      const promesa = servicio.actualizarRemota('a/b', { title: 'X', completed: true });

      const peticion = http.expectOne(`${environment.api.url}/todos/a%2Fb`);
      expect(peticion.request.method).toBe('PUT');
      peticion.flush({ id: 'a/b', title: 'X', completed: true });

      expect((await promesa).ok).toBe(true);
    });

    it('elimina con DELETE', async () => {
      const promesa = servicio.eliminarRemota('7');

      const peticion = http.expectOne(`${environment.api.url}/todos/7`);
      expect(peticion.request.method).toBe('DELETE');
      peticion.flush({});

      expect((await promesa).ok).toBe(true);
    });
  });

  describe('tratamiento de errores', () => {
    it('reintenta ante un fallo de red y acaba informando "sin conexión"', async () => {
      vi.useFakeTimers();
      try {
        const promesa = servicio.crearRemota({ title: 'X', completed: false });

        // Status 0 es lo que entrega el WebView cuando no hay red. Se falla el
        // intento inicial y los dos reintentos, avanzando el reloj para saltar
        // la espera creciente entre uno y otro.
        let intentos = 0;
        for (let i = 0; i <= environment.api.reintentos; i++) {
          const peticiones = http.match(`${environment.api.url}/todos`);
          intentos += peticiones.length;
          peticiones.forEach((peticion) =>
            peticion.error(new ProgressEvent('error'), { status: 0 }),
          );
          await vi.advanceTimersByTimeAsync(2_000);
        }

        const respuesta = await promesa;

        expect(intentos).toBe(environment.api.reintentos + 1);
        expect(respuesta.ok).toBe(false);
        expect(respuesta.codigo).toBe('sin-conexion');
        expect(respuesta.mensaje).toContain('teléfono');
        expect(respuesta.datos).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('no reintenta un 404, porque repetirlo no cambia el resultado', async () => {
      const promesa = servicio.eliminarRemota('999');

      http
        .expectOne(`${environment.api.url}/todos/999`)
        .flush('No existe', { status: 404, statusText: 'Not Found' });

      const respuesta = await promesa;
      expect(respuesta.codigo).toBe('no-encontrado');
      http.verify(); // No quedó ninguna petición extra pendiente.
    });

    it('traduce un 403 a acceso denegado sin reintentar', async () => {
      const promesa = servicio.crearRemota({ title: 'X', completed: false });

      http
        .expectOne(`${environment.api.url}/todos`)
        .flush('Prohibido', { status: 403, statusText: 'Forbidden' });

      expect((await promesa).codigo).toBe('no-autorizado');
      http.verify();
    });

    it('mide la duración de cada llamada, también cuando falla', async () => {
      const promesa = servicio.eliminarRemota('1');

      http
        .expectOne(`${environment.api.url}/todos/1`)
        .flush('No existe', { status: 404, statusText: 'Not Found' });

      const respuesta = await promesa;
      expect(respuesta.duracionMs).toBeGreaterThanOrEqual(0);
    });
  });
});
