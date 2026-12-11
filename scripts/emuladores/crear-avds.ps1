<#
.SYNOPSIS
    Crea los cuatro dispositivos virtuales con los que se prueba la aplicación.

.DESCRIPTION
    La matriz cubre tres versiones de Android y dos tamaños de pantalla:

      Android 11 (API 30)  equipo antiguo que todavía está en uso
      Android 14 (API 34)  parque actual, dispositivo de referencia
      Android 16 (API 36)  versión más reciente
      Tablet    (API 36)   pantalla ancha, para que la interfaz no se rompa

    El script descarga la imagen de sistema que falte y escribe a mano la
    configuración de hardware: avdmanager deja el emulador con 512 MB de RAM y
    sin cámara emulada, y con eso la aplicación no arranca bien ni se puede
    probar la fotografía.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts/emuladores/crear-avds.ps1
#>
[CmdletBinding()]
param(
    [string]$Sdk = "$env:USERPROFILE\Android\Sdk"
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $Sdk)) {
    throw "No se encontró el SDK de Android en $Sdk. Indique la ruta con -Sdk."
}

$sdkmanager = Join-Path $Sdk 'cmdline-tools\latest\bin\sdkmanager.bat'
$avdmanager = Join-Path $Sdk 'cmdline-tools\latest\bin\avdmanager.bat'
foreach ($herramienta in @($sdkmanager, $avdmanager)) {
    if (-not (Test-Path $herramienta)) {
        throw "Falta $herramienta. Instale las command-line tools del SDK."
    }
}

$env:ANDROID_HOME = $Sdk
$env:ANDROID_SDK_ROOT = $Sdk

$dispositivos = @(
    @{ Nombre = 'MisTareas_API30_Pixel4';  Api = 30; Perfil = 'pixel_4';       Ancho = 1080; Alto = 2280; Dpi = 440 }
    @{ Nombre = 'MisTareas_API34_Pixel6';  Api = 34; Perfil = 'pixel_6';       Ancho = 1080; Alto = 2400; Dpi = 420 }
    @{ Nombre = 'MisTareas_API36_Pixel7';  Api = 36; Perfil = 'pixel_7';       Ancho = 1080; Alto = 2400; Dpi = 420 }
    @{ Nombre = 'MisTareas_API36_Tablet';  Api = 36; Perfil = 'medium_tablet'; Ancho = 2560; Alto = 1600; Dpi = 320 }
)

foreach ($dispositivo in $dispositivos) {
    $imagen = "system-images;android-$($dispositivo.Api);google_apis;x86_64"

    Write-Host "== $($dispositivo.Nombre) ==" -ForegroundColor Cyan
    Write-Host "   Imagen de sistema: $imagen"
    & $sdkmanager --install $imagen | Out-Null

    # --force reemplaza el dispositivo si ya existía, para que el script se
    # pueda volver a ejecutar sin tener que borrar nada a mano.
    & $avdmanager create avd --force --name $dispositivo.Nombre --package $imagen --device $dispositivo.Perfil | Out-Null

    $config = Join-Path $env:USERPROFILE ".android\avd\$($dispositivo.Nombre).avd\config.ini"
    if (-not (Test-Path $config)) {
        throw "No se creó $config"
    }

    $ajustes = [ordered]@{
        'hw.lcd.width'          = $dispositivo.Ancho
        'hw.lcd.height'         = $dispositivo.Alto
        'hw.lcd.density'        = $dispositivo.Dpi
        'hw.ramSize'            = '2G'
        'disk.dataPartition.size' = '10G'
        'hw.camera.back'        = 'emulated'
        'hw.gpu.enabled'        = 'yes'
        'hw.gpu.mode'           = 'auto'
    }

    $lineas = Get-Content $config | Where-Object {
        $clave = ($_ -split '=', 2)[0].Trim()
        -not $ajustes.Contains($clave)
    }
    foreach ($clave in $ajustes.Keys) {
        $lineas += "$clave=$($ajustes[$clave])"
    }
    Set-Content -Path $config -Value $lineas -Encoding ascii

    Write-Host "   Listo: $($dispositivo.Ancho)x$($dispositivo.Alto) @ $($dispositivo.Dpi) dpi, 2 GB de RAM, cámara trasera emulada"
}

Write-Host ''
Write-Host 'Dispositivos disponibles:' -ForegroundColor Green
& $avdmanager list avd -c
