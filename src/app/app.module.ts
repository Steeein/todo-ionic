import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { APP_INITIALIZER, NgModule, inject } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import { RouteReuseStrategy } from '@angular/router';

// Ojo con el punto de entrada: `@ionic/angular` apunta al paquete
// *standalone* y `@ionic/angular/lazy` al de módulos, y cada uno declara sus
// propias clases de controlador. Mezclarlos no da error de compilación —los
// nombres existen en ambos— pero en ejecución el proveedor registrado aquí es
// de una clase y el `inject()` de la página pide la otra, con lo que Angular
// lanza NG0201. Esta aplicación usa NgModules, así que **todo** el código
// importa de `/lazy`.
import { IonicModule, IonicRouteStrategy } from '@ionic/angular/lazy';

import { AppComponent } from './app.component';
import { AppRoutingModule } from './app-routing.module';
import { RegistroService } from './core/registro.service';
import { environment } from '../environments/environment';

/**
 * Arranque de la aplicación.
 *
 * El inicializador deja el registro listo antes de que se cree la primera
 * página: fija el nivel según el entorno (en producción no se emiten mensajes
 * de depuración) y engancha los errores no controlados, de modo que cualquier
 * excepción que ocurra durante el arranque ya quede capturada.
 */
function inicializarDiagnostico(): () => void {
  const registro = inject(RegistroService);
  return () => {
    registro.configurarNivel(environment.nivelRegistro);
    registro.capturarErroresGlobales();
    registro.info('Arranque', 'Aplicación iniciada', {
      produccion: environment.production,
      api: environment.api.url,
    });
  };
}

@NgModule({
  declarations: [AppComponent],
  imports: [BrowserModule, IonicModule.forRoot(), AppRoutingModule],
  providers: [
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
    provideHttpClient(withInterceptorsFromDi()),
    {
      provide: APP_INITIALIZER,
      useFactory: inicializarDiagnostico,
      multi: true,
    },
  ],
  bootstrap: [AppComponent],
})
export class AppModule {}
