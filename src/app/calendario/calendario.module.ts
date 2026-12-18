import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular/lazy';

import { CalendarioPage } from './calendario.page';
import { CalendarioPageRoutingModule } from './calendario-routing.module';

@NgModule({
  imports: [CommonModule, FormsModule, IonicModule, CalendarioPageRoutingModule],
  declarations: [CalendarioPage],
})
export class CalendarioPageModule {}
