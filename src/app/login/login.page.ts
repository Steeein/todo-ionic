import { ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { AbstractControl, FormBuilder, FormGroup, ValidationErrors, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ToastController } from '@ionic/angular/lazy';
import { addIcons } from 'ionicons';
import {
  eyeOffOutline,
  eyeOutline,
  lockClosedOutline,
  logInOutline,
  mailOutline,
  personAddOutline,
  personOutline,
  shieldCheckmarkOutline,
} from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import { RegistroService } from '../core/registro.service';
import { TareaService } from '../services/tarea.service';

type Modo = 'entrar' | 'crear';

@Component({
  selector: 'app-login',
  templateUrl: 'login.page.html',
  styleUrls: ['login.page.scss'],
  standalone: false,
})
export class LoginPage implements OnInit {
  modo: Modo = 'entrar';
  formulario!: FormGroup;
  mostrarContrasena = false;
  trabajando = false;
  mensajeError: string | null = null;
  hayCuentas = false;

  // Pantalla a la que se llega tras entrar. Es la agenda, que es la razón
  // de ser de la aplicación; la lista de tareas quedó como pantalla
  // secundaria accesible desde el menú.
  private redirigirA = '/eventos';

  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly tareas = inject(TareaService);
  private readonly registro = inject(RegistroService);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);
  private readonly toastCtrl = inject(ToastController);
  private readonly cdr = inject(ChangeDetectorRef);

  constructor() {
    // El formulario se arma en el constructor, no en `ngOnInit`: esa función
    // es asíncrona (consulta cuántas cuentas hay) y la plantilla se dibuja
    // antes de que termine. Si `formulario` todavía no existe en ese primer
    // dibujado, Angular lanza NG01052 ("formGroup expects a FormGroup
    // instance") y la pantalla queda a medio construir. Detectado con las
    // pruebas de extremo a extremo.
    this.construirFormulario();

    addIcons({
      eyeOffOutline,
      eyeOutline,
      lockClosedOutline,
      logInOutline,
      mailOutline,
      personAddOutline,
      personOutline,
      shieldCheckmarkOutline,
    });
  }

  async ngOnInit(): Promise<void> {
    this.redirigirA = this.ruta.snapshot.queryParamMap.get('redirigirA') ?? '/eventos';
    this.hayCuentas = (await this.auth.contarUsuarios()) > 0;

    // En un dispositivo sin cuentas la pantalla útil es la de registro.
    const modo: Modo = this.hayCuentas ? 'entrar' : 'crear';
    if (modo !== this.modo) {
      this.modo = modo;
      this.construirFormulario();
    }
    this.cdr.markForCheck();
  }

  get esCrear(): boolean {
    return this.modo === 'crear';
  }

  /** Problemas de la contraseña según la política, para listarlos en pantalla. */
  get problemasContrasena(): string[] {
    const control = this.formulario?.get('contrasena');
    if (!control || (!control.dirty && !control.touched)) {
      return [];
    }
    return (control.errors?.['politica'] as string[] | undefined) ?? [];
  }

  cambiarModo(modo: Modo): void {
    this.modo = modo;
    this.mensajeError = null;
    this.construirFormulario();
  }

  async enviar(): Promise<void> {
    this.mensajeError = null;

    if (this.formulario.invalid) {
      this.formulario.markAllAsTouched();
      return;
    }

    this.trabajando = true;
    this.cdr.markForCheck();

    try {
      const { correo, contrasena, nombre } = this.formulario.value;
      const resultado = this.esCrear
        ? await this.auth.registrar(correo, contrasena, nombre ?? '')
        : await this.auth.iniciarSesion(correo, contrasena);

      if (!resultado.ok) {
        this.mensajeError = resultado.mensaje;
        this.registro.aviso('Login', 'Autenticación rechazada', { codigo: resultado.codigo });
        return;
      }

      // La lista en memoria es de la sesión anterior: se descarta y se vuelve
      // a leer con la clave del usuario que acaba de entrar.
      this.tareas.olvidar();
      await this.tareas.inicializar();

      await this.avisar(resultado.mensaje, 'success');
      await this.router.navigateByUrl(this.redirigirA, { replaceUrl: true });
    } finally {
      this.trabajando = false;
      this.cdr.markForCheck();
    }
  }

  private construirFormulario(): void {
    this.formulario = this.fb.group({
      nombre: [''],
      correo: ['', [Validators.required, Validators.email]],
      contrasena: ['', [Validators.required, this.validadorDePolitica()]],
    });

    if (this.esCrear) {
      this.formulario.get('nombre')?.addValidators([Validators.required, Validators.minLength(2)]);
      this.formulario.get('nombre')?.updateValueAndValidity();
    }
  }

  /**
   * Valida la contraseña contra la política del servicio de autenticación.
   *
   * La regla vive en `AuthService`, no en el formulario: así el registro por
   * interfaz y cualquier otra vía de creación de cuentas aplican exactamente
   * el mismo criterio, y la política se puede probar sin montar la pantalla.
   * Al crear cuenta se exige la política completa; al entrar sólo se exige que
   * el campo no esté vacío, porque una cuenta antigua podría tener una
   * contraseña que ya no cumple y hay que dejarla entrar para cambiarla.
   */
  private validadorDePolitica() {
    return (control: AbstractControl): ValidationErrors | null => {
      if (!this.esCrear) {
        return null;
      }
      const evaluacion = this.auth.evaluarContrasena(control.value ?? '');
      return evaluacion.valida ? null : { politica: evaluacion.problemas };
    };
  }

  private async avisar(mensaje: string, color: string): Promise<void> {
    const toast = await this.toastCtrl.create({
      message: mensaje,
      duration: 2400,
      color,
      position: 'bottom',
    });
    await toast.present();
  }
}
