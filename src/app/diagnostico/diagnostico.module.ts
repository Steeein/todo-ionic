import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular/lazy';

import { DiagnosticoPageRoutingModule } from './diagnostico-routing.module';
import { DiagnosticoPage } from './diagnostico.page';

@NgModule({
  imports: [CommonModule, FormsModule, IonicModule, DiagnosticoPageRoutingModule],
  declarations: [DiagnosticoPage],
})
export class DiagnosticoPageModule {}
