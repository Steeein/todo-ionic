import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { CamaraService } from './camara.service';
import { dobles, reiniciarPlugins } from '../testing/plugins';

/**
 * Pruebas automatizadas del periférico cámara.
 *
 * Se verifica la captura correcta, el almacenamiento de la imagen como archivo
 * en plataformas nativas, la optimización solicitada al plugin (tamaño y
 * calidad), y el manejo de cancelación, permisos denegados y respuestas vacías.
 */
vi.mock('@capacitor/camera', () => import('../testing/plugins').then((m) => m.camara()));
vi.mock('@capacitor/geolocation', () => import('../testing/plugins').then((m) => m.geolocalizacion()));
vi.mock('@capacitor/motion', () => import('../testing/plugins').then((m) => m.movimiento()));
vi.mock('@capacitor/filesystem', () => import('../testing/plugins').then((m) => m.sistemaDeArchivos()));
vi.mock('@capacitor/network', () => import('../testing/plugins').then((m) => m.red()));
vi.mock('@capacitor/preferences', () => import('../testing/plugins').then((m) => m.preferencias()));
vi.mock('@capacitor/core', () => import('../testing/plugins').then((m) => m.nucleo()));

const DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

describe('CamaraService (periférico cámara)', () => {
  let servicio: CamaraService;

  beforeEach(() => {
    reiniciarPlugins();
    dobles.camaraVerificarPermisos.mockResolvedValue({ camera: 'granted', photos: 'granted' });
    dobles.archivoEscribir.mockResolvedValue({ uri: '/data/user/0/app/files/tarea.jpeg' });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    servicio = TestBed.inject(CamaraService);
  });

  it('captura la foto y la guarda como archivo en el dispositivo', async () => {
    dobles.camaraTomarFoto.mockResolvedValue({ dataUrl: DATA_URL, format: 'jpeg' });

    const resultado = await servicio.capturar('camara');

    expect(resultado.ok).toBe(true);
    if (resultado.ok) {
      expect(dobles.archivoEscribir).toHaveBeenCalledTimes(1);
      // Se guarda sólo el base64, sin el prefijo del data URL.
      expect(dobles.archivoEscribir.mock.calls[0][0].data).toBe('/9j/4AAQSkZJRg==');
      expect(resultado.datos.uri).toBe('/data/user/0/app/files/tarea.jpeg');
      expect(resultado.datos.src).toContain('capacitor://');
      expect(resultado.datos.formato).toBe('jpeg');
    }
  });

  it('solicita la imagen ya optimizada (ancho y calidad limitados)', async () => {
    dobles.camaraTomarFoto.mockResolvedValue({ dataUrl: DATA_URL, format: 'jpeg' });

    await servicio.capturar('camara');

    expect(dobles.camaraTomarFoto).toHaveBeenCalledWith(
      expect.objectContaining({ width: 800, quality: 70, correctOrientation: true }),
    );
  });

  it('usa la galería cuando el origen es "galeria"', async () => {
    dobles.camaraTomarFoto.mockResolvedValue({ dataUrl: DATA_URL, format: 'png' });

    await servicio.capturar('galeria');

    expect(dobles.camaraTomarFoto).toHaveBeenCalledWith(expect.objectContaining({ source: 'PHOTOS' }));
  });

  it('en navegador conserva el data URL sin tocar el sistema de archivos', async () => {
    dobles.esPlataformaNativa.mockReturnValue(false);
    // jsdom no implementa mediaDevices: se simula el soporte del navegador.
    Object.defineProperty(navigator, 'mediaDevices', { value: {}, configurable: true });
    dobles.camaraTomarFoto.mockResolvedValue({ dataUrl: DATA_URL, format: 'jpeg' });

    const resultado = await servicio.capturar('camara');

    expect(dobles.archivoEscribir).not.toHaveBeenCalled();
    expect(resultado.ok).toBe(true);
    if (resultado.ok) {
      expect(resultado.datos.src).toBe(DATA_URL);
    }
  });

  it('conserva la foto en memoria si falla la escritura del archivo', async () => {
    dobles.camaraTomarFoto.mockResolvedValue({ dataUrl: DATA_URL, format: 'jpeg' });
    dobles.archivoEscribir.mockRejectedValue(new Error('disk full'));

    const resultado = await servicio.capturar('camara');

    expect(resultado.ok).toBe(true);
    if (resultado.ok) {
      expect(resultado.datos.src).toBe(DATA_URL);
      expect(resultado.datos.uri).toBeUndefined();
    }
  });

  it('trata la cancelación del usuario como un caso esperado, no como error', async () => {
    dobles.camaraTomarFoto.mockRejectedValue(new Error('User cancelled photos app'));

    const resultado = await servicio.capturar('camara');

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('cancelado');
    }
  });

  it('no abre la cámara cuando el permiso está bloqueado', async () => {
    dobles.camaraVerificarPermisos.mockResolvedValue({ camera: 'denied', photos: 'denied' });

    const resultado = await servicio.capturar('camara');

    expect(dobles.camaraTomarFoto).not.toHaveBeenCalled();
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('permiso-bloqueado');
    }
  });

  it('informa permiso denegado cuando el usuario rechaza el diálogo', async () => {
    dobles.camaraVerificarPermisos.mockResolvedValue({ camera: 'prompt', photos: 'prompt' });
    dobles.camaraPedirPermisos.mockResolvedValue({ camera: 'denied', photos: 'denied' });

    const resultado = await servicio.capturar('camara');

    expect(dobles.camaraPedirPermisos).toHaveBeenCalledTimes(1);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('permiso-denegado');
    }
  });

  it('rechaza una respuesta sin imagen en lugar de adjuntar datos vacíos', async () => {
    dobles.camaraTomarFoto.mockResolvedValue({ format: 'jpeg' });

    const resultado = await servicio.capturar('camara');

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('datos-invalidos');
    }
  });

  it('informa cuando el dispositivo no tiene cámara disponible', async () => {
    dobles.pluginDisponible.mockReturnValue(false);

    const resultado = await servicio.capturar('camara');

    expect(resultado.ok).toBe(false);
    if (!resultado.ok) {
      expect(resultado.motivo).toBe('no-disponible');
    }
  });

  it('borra el archivo de la foto al eliminarla en plataformas nativas', async () => {
    dobles.archivoBorrar.mockResolvedValue(undefined);

    await servicio.eliminar({
      src: 'capacitor:///data/foto.jpeg',
      uri: '/data/foto.jpeg',
      formato: 'jpeg',
      capturadaEn: new Date().toISOString(),
    });

    expect(dobles.archivoBorrar).toHaveBeenCalledWith({ path: '/data/foto.jpeg' });
  });

  it('no falla al eliminar una tarea sin foto', async () => {
    await expect(servicio.eliminar(null)).resolves.toBeUndefined();
    expect(dobles.archivoBorrar).not.toHaveBeenCalled();
  });
});
