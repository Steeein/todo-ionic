import { NgModule } from '@angular/core';
import { PreloadAllModules, RouterModule, Routes } from '@angular/router';

import { invitadoGuard, sesionGuard } from './core/sesion.guard';

/**
 * Tabla de rutas.
 *
 * La evaluación de cierre suma cuatro pantallas: la agenda de eventos, que
 * pasa a ser la pantalla inicial, los calendarios externos, el perfil con las
 * preferencias de notificación y la de accesibilidad. Las tareas de las
 * unidades anteriores siguen disponibles en `/home`: el examen amplía la
 * aplicación, no la reemplaza.
 *
 * `accesibilidad` es la única de las nuevas sin `sesionGuard`, y es una
 * decisión de accesibilidad: alguien que necesita ampliar el texto o activar
 * el alto contraste tiene que poder hacerlo **antes** de leer el formulario de
 * acceso. La pantalla no muestra ningún dato del usuario, así que abrirla sin
 * sesión no expone nada.
 *
 * Todas las pantallas con datos del usuario llevan `sesionGuard`. Dejar la
 * protección en la tabla y no dentro de cada página hace que una ruta nueva
 * sin guardián se note a simple vista en la revisión de código, que es
 * exactamente el tipo de descuido que busca una auditoría.
 */
const routes: Routes = [
  {
    path: 'login',
    canActivate: [invitadoGuard],
    loadChildren: () => import('./login/login.module').then((m) => m.LoginPageModule),
  },
  {
    path: 'eventos',
    canActivate: [sesionGuard],
    loadChildren: () => import('./eventos/eventos.module').then((m) => m.EventosPageModule),
  },
  {
    path: 'calendario',
    canActivate: [sesionGuard],
    loadChildren: () =>
      import('./calendario/calendario.module').then((m) => m.CalendarioPageModule),
  },
  {
    path: 'perfil',
    canActivate: [sesionGuard],
    loadChildren: () => import('./perfil/perfil.module').then((m) => m.PerfilPageModule),
  },
  {
    path: 'accesibilidad',
    loadChildren: () =>
      import('./accesibilidad/accesibilidad.module').then((m) => m.AccesibilidadPageModule),
  },
  {
    path: 'home',
    canActivate: [sesionGuard],
    loadChildren: () => import('./home/home.module').then((m) => m.HomePageModule),
  },
  {
    path: 'perifericos',
    canActivate: [sesionGuard],
    loadChildren: () =>
      import('./perifericos/perifericos.module').then((m) => m.PerifericosPageModule),
  },
  {
    path: 'diagnostico',
    canActivate: [sesionGuard],
    loadChildren: () =>
      import('./diagnostico/diagnostico.module').then((m) => m.DiagnosticoPageModule),
  },
  {
    path: 'acerca',
    loadChildren: () => import('./acerca/acerca.module').then((m) => m.AcercaPageModule),
  },
  {
    path: '',
    redirectTo: 'eventos',
    pathMatch: 'full',
  },
];

@NgModule({
  imports: [RouterModule.forRoot(routes, { preloadingStrategy: PreloadAllModules })],
  exports: [RouterModule],
})
export class AppRoutingModule {}
