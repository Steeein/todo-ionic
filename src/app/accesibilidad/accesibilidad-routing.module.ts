import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';

import { AccesibilidadPage } from './accesibilidad.page';

const routes: Routes = [
  {
    path: '',
    component: AccesibilidadPage,
  },
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule],
})
export class AccesibilidadPageRoutingModule {}
