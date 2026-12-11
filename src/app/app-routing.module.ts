import { NgModule } from '@angular/core';
import { PreloadAllModules, RouterModule, Routes } from '@angular/router';

import { invitadoGuard, sesionGuard } from './core/sesion.guard';

/**
 * Tabla de rutas.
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
    redirectTo: 'home',
    pathMatch: 'full',
  },
];

@NgModule({
  imports: [RouterModule.forRoot(routes, { preloadingStrategy: PreloadAllModules })],
  exports: [RouterModule],
})
export class AppRoutingModule {}
