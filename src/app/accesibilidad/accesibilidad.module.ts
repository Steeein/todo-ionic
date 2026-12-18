import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular/lazy';

import { AccesibilidadPage } from './accesibilidad.page';
import { AccesibilidadPageRoutingModule } from './accesibilidad-routing.module';

@NgModule({
  imports: [CommonModule, FormsModule, IonicModule, AccesibilidadPageRoutingModule],
  declarations: [AccesibilidadPage],
})
export class AccesibilidadPageModule {}
