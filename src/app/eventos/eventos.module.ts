import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonicModule } from '@ionic/angular/lazy';

import { EventoFormularioComponent } from './evento-formulario.component';
import { EventosPage } from './eventos.page';
import { EventosPageRoutingModule } from './eventos-routing.module';

/**
 * El formulario modal se declara aquí, junto a la página que lo abre. Es el
 * único sitio desde donde se usa, así que viaja en el mismo paquete que se
 * carga de forma diferida: no se descarga hasta que el usuario entra en la
 * agenda.
 */
@NgModule({
  imports: [CommonModule, FormsModule, IonicModule, EventosPageRoutingModule],
  declarations: [EventosPage, EventoFormularioComponent],
})
export class EventosPageModule {}
