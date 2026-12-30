// Graba las entradas USB de la XR18 en un WAV mono de 24 bits por canal (macOS, CoreAudio, sin ffmpeg).
// Lo compila y lo lanza herramientas/grabar-usb.js:
//   grabador <carpeta> <nombre del dispositivo> <segundos, 0 = sin límite> <canal:archivo> [<canal:archivo>…]
// Escribe una línea JSON por segundo. Termina bien (con los WAV cerrados) con SIGINT, SIGTERM o al cerrarse la entrada.
import AVFoundation
import CoreAudio
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
func di(_ o: [String: Any]) { print(String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)!) }
func fallo(_ codigo: String, _ texto: String) -> Never { di(["error": codigo, "texto": texto]); exit(2) }

let args = CommandLine.arguments
guard args.count >= 5, let limite = Double(args[3]) else { fallo("uso", "faltan argumentos") }
let carpeta = URL(fileURLWithPath: args[1]), buscado = args[2].lowercased()
let pistas: [(canal: Int, archivo: String)] = args[4...].map { a in
  let p = a.split(separator: ":", maxSplits: 1); return (Int(p[0])!, String(p[1]))
}

// ---- Permiso de micrófono (macOS lo pide para cualquier entrada de audio; sin él llega silencio)
func permiso() -> Bool {
  switch AVCaptureDevice.authorizationStatus(for: .audio) {
  case .authorized: return true
  case .notDetermined:
    di(["aviso": "permiso"])
    let s = DispatchSemaphore(value: 0); var si = false
    AVCaptureDevice.requestAccess(for: .audio) { si = $0; s.signal() }
    s.wait(); return si
  default: return false
  }
}
// Con «SIMULADO» no se abre ninguna entrada: 18 canales con un tono de 100,37 Hz × canal (para probar sin consola).
let simulado = args[2] == "SIMULADO"
if !simulado && !permiso() { fallo("permiso", "macOS no deja usar el micrófono a esta app") }

// ---- Dispositivo
func direccion(_ sel: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: sel, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}
func dispositivos() -> [AudioDeviceID] {
  var a = direccion(kAudioHardwarePropertyDevices), n: UInt32 = 0
  AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &n)
  var ids = [AudioDeviceID](repeating: 0, count: Int(n) / MemoryLayout<AudioDeviceID>.size)
  AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &n, &ids)
  return ids
}
func nombre(_ d: AudioDeviceID) -> String {
  var a = direccion(kAudioObjectPropertyName), s: Unmanaged<CFString>?, n = UInt32(MemoryLayout<CFString?>.size)
  guard AudioObjectGetPropertyData(d, &a, 0, nil, &n, &s) == noErr, let s else { return "" }
  return s.takeRetainedValue() as String
}
func canales(_ d: AudioDeviceID) -> Int {
  var a = direccion(kAudioDevicePropertyStreamConfiguration, kAudioObjectPropertyScopeInput), n: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(d, &a, 0, nil, &n) == noErr, n > 0 else { return 0 }
  let p = UnsafeMutableRawPointer.allocate(byteCount: Int(n), alignment: 16); defer { p.deallocate() }
  guard AudioObjectGetPropertyData(d, &a, 0, nil, &n, p) == noErr else { return 0 }
  return UnsafeMutableAudioBufferListPointer(p.assumingMemoryBound(to: AudioBufferList.self)).reduce(0) { $0 + Int($1.mNumberChannels) }
}
guard let dev = simulado ? 0 : dispositivos().first(where: { canales($0) > 0 && nombre($0).lowercased().contains(buscado) }) else {
  fallo("dispositivo", "no aparece ninguna entrada de audio «\(args[2])»")
}
let nCanales = simulado ? 18 : canales(dev)
if let m = pistas.map(\.canal).max(), m > nCanales { fallo("canales", "\(nombre(dev)) tiene \(nCanales) canales de entrada y hace falta el \(m)") }
var frec = simulado ? 48000.0 : 0.0
if !simulado { var a = direccion(kAudioDevicePropertyNominalSampleRate), n = UInt32(8); AudioObjectGetPropertyData(dev, &a, 0, nil, &n, &frec) }
guard frec > 0 else { fallo("frecuencia", "no se pudo leer la frecuencia de muestreo") }

// ---- Leer con margen. La consola entrega el audio USB a trompicones: con el buffer normal (512) a veces se leía el final
// del bloque antes de que llegara, y quedaba grabado un trozo viejo del anillo del controlador (un chasquido). Con un
// buffer grande y empezando a leer a mitad del ciclo, el audio lleva decenas de ms escrito cuando se lee.
var bloque: UInt32 = 512
if !simulado {
  var a = direccion(kAudioDevicePropertyBufferFrameSizeRange), r = AudioValueRange(), n = UInt32(MemoryLayout<AudioValueRange>.size)
  if AudioObjectGetPropertyData(dev, &a, 0, nil, &n, &r) == noErr {
    a = direccion(kAudioDevicePropertyBufferFrameSize)
    var q = UInt32(max(r.mMinimum, min(r.mMaximum, 4096)))
    AudioObjectSetPropertyData(dev, &a, 0, nil, 4, &q)
    n = 4; AudioObjectGetPropertyData(dev, &a, 0, nil, &n, &bloque)
  }
  a = direccion(kAudioDevicePropertyIOCycleUsage)
  var uso: Float32 = 0.5
  AudioObjectSetPropertyData(dev, &a, 0, nil, 4, &uso)
}
// ('ring' = kAudioDevicePropertyZeroTimeStampPeriod) Tamaños posibles del anillo: un trozo viejo es idéntico, en todos los canales, a lo de hace un anillo entero.
var anillos = [Int(frec) / 4]
if !simulado {
  var a = direccion(0x7269_6E67), v: UInt32 = 0, n = UInt32(4)
  if AudioObjectGetPropertyData(dev, &a, 0, nil, &n, &v) == noErr, v >= 1024, v <= 200_000, Int(v) != anillos[0] { anillos.append(Int(v)) }
}

// ---- WAV mono de 24 bits. La cabecera se actualiza cada pocos segundos: si algo se corta, el archivo se puede abrir.
final class Wav {
  let h: FileHandle; var bytes = 0; var datos = Data()
  init(_ url: URL) throws {
    guard FileManager.default.createFile(atPath: url.path, contents: nil) else { throw CocoaError(.fileWriteUnknown) }
    h = try FileHandle(forWritingTo: url); try h.write(contentsOf: cabecera())
  }
  func cabecera() -> Data {
    var d = Data()
    func t(_ s: String) { d.append(s.data(using: .ascii)!) }
    func u32(_ v: Int) { withUnsafeBytes(of: UInt32(v).littleEndian) { d.append(contentsOf: $0) } }
    func u16(_ v: Int) { withUnsafeBytes(of: UInt16(v).littleEndian) { d.append(contentsOf: $0) } }
    t("RIFF"); u32(36 + bytes + (bytes & 1)); t("WAVE"); t("fmt "); u32(16); u16(1); u16(1); u32(Int(frec)); u32(Int(frec) * 3); u16(3); u16(24); t("data"); u32(bytes)
    return d
  }
  func volcar(cerrar: Bool = false) throws {
    try h.write(contentsOf: datos); bytes += datos.count; datos.removeAll(keepingCapacity: true)
    if cerrar && bytes & 1 == 1 { try h.write(contentsOf: Data([0])) }
    try h.seek(toOffset: 0); try h.write(contentsOf: cabecera()); try h.seekToEnd()
    if cerrar { try h.close() }
  }
}
var wavs: [Wav] = []
do { wavs = try pistas.map { try Wav(carpeta.appendingPathComponent($0.archivo)) } } catch { fallo("archivo", error.localizedDescription) }

// ---- Grabación: el bloque se recibe en el propio hilo de audio (sin cola), que solo copia; se escribe en otra cola.
let escritura = DispatchQueue(label: "escritura", qos: .userInitiated), audio = DispatchQueue(label: "audio", qos: .userInteractive)
var frames = 0, huecos = 0, perdidas = 0, esperado = -1.0
var pico = [Float](repeating: 0, count: pistas.count), picoTotal = pico, saturadas = [Int](repeating: 0, count: pistas.count)
var ultimo = Date(), terminado = false, proc: AudioDeviceIOProcID?

// Busca trozos viejos en lo que acaba de llegar. `historia` guarda las últimas muestras de todos los canales.
let largo = anillos.max()! + 16384
var historia = [Float](repeating: 0, count: largo * nCanales), total = 0
var racha = [Int](repeating: 0, count: anillos.count), peso = racha, ceros = 0, silencios = 0, viejos = 0, viejas = 0, trozos: [[Int]] = []
func cerrarRacha(_ j: Int, _ fin: Int) {
  // Seis muestras seguidas iguales, o menos si coinciden muchos canales con sonido a la vez: no es casualidad.
  if racha[j] >= 6 || peso[j] >= 12 { apuntar(fin, racha[j]) }
  racha[j] = 0; peso[j] = 0
}
func apuntar(_ fin: Int, _ n: Int) { viejos += 1; viejas += n; if trozos.count < 200_000 { trozos.append([fin - n, n]) } }
func buscarViejos(_ m: [Float], _ n: Int, _ inicio: Int) { // inicio: posición en el archivo de la primera muestra
  m.withUnsafeBufferPointer { m in historia.withUnsafeMutableBufferPointer { h in
    for f in 0..<n {
      let i = total + f, fila = (i % largo) * nCanales
      // Silencio exacto en todos los canales entre dos momentos con sonido: el reloj del Mac y el de la consola no van a
      // la par y el sistema rellena con ceros (de 8 en 8 muestras).
      var nulo = true
      for c in 0..<nCanales where m[f * nCanales + c] != 0 { nulo = false; break }
      if nulo { ceros += 1 } else { if ceros >= 4 && ceros < Int(frec) && ceros < i { silencios += 1; if trozos.count < 200_000 { trozos.append([inicio + f - ceros, ceros, 1]) } }; ceros = 0 }
      for (j, d) in anillos.enumerated() {
        var igual = i >= d, suena = 0
        if igual {
          let v = ((i - d) % largo) * nCanales
          for c in 0..<nCanales { let x = m[f * nCanales + c]; if x != h[v + c] { igual = false; break }; if x != 0 { suena += 1 } }
        }
        if igual && suena > 0 { racha[j] += 1; peso[j] += suena >= 6 ? suena : 0 } else if racha[j] > 0 { cerrarRacha(j, inicio + f) }
      }
      for c in 0..<nCanales { h[fila + c] = m[f * nCanales + c] }
    }
  } }
  total += n
}

func terminar(_ motivo: String) { // en la cola de escritura
  if terminado { return }
  terminado = true
  if let proc { AudioDeviceStop(dev, proc) }
  var err = ""
  for w in wavs { do { try w.volcar(cerrar: true) } catch { err = error.localizedDescription } }
  var o: [String: Any] = ["fin": motivo, "segundos": Double(frames) / frec, "huecos": huecos, "perdidas": perdidas, "silencios": silencios, "viejos": viejos, "viejas": viejas, "trozos": trozos, "saturadas": saturadas, "picos": picoTotal.map { Double($0) }]
  if !err.isEmpty { o["error"] = "disco"; o["texto"] = err }
  di(o)
  exit(motivo == "ok" && err.isEmpty ? 0 : 3)
}
@Sendable func añadir(_ i: Int, _ x: Float) {
  let v = Int32((max(-1, min(1, x)) * 8388607).rounded())
  wavs[i].datos.append(UInt8(truncatingIfNeeded: v)); wavs[i].datos.append(UInt8(truncatingIfNeeded: v >> 8)); wavs[i].datos.append(UInt8(truncatingIfNeeded: v >> 16))
}
func procesar(_ m: [Float], _ n: Int, _ tiempo: Double) {
  if terminado { return }
  ultimo = Date()
  // Si el sistema se saltó muestras, se rellena con silencio para que la duración y la sincronía sean las reales.
  if esperado >= 0 && tiempo > esperado + 0.5 {
    let falta = Int(tiempo - esperado); huecos += 1; perdidas += falta
    let r = min(falta, Int(frec) * 10)
    for w in wavs { w.datos.append(Data(count: r * 3)) }
    frames += r
  }
  esperado = tiempo + Double(n)
  var usar = n
  if limite > 0 { usar = min(n, max(0, Int(limite * frec) - frames)) }
  buscarViejos(m, usar, frames)
  for (i, p) in pistas.enumerated() {
    var mx: Float = 0, k = p.canal - 1
    for _ in 0..<usar { let x = m[k]; k += nCanales; añadir(i, x); let a = abs(x); if a > mx { mx = a }; if a >= 0.9999 { saturadas[i] += 1 } }
    if mx > pico[i] { pico[i] = mx }
    if mx > picoTotal[i] { picoTotal[i] = mx }
  }
  frames += usar
  if limite > 0 && frames >= Int(limite * frec) { terminar("ok") }
}

var falso: DispatchSourceTimer?, muestra = 0
if simulado {
  let r = DispatchSource.makeTimerSource(queue: audio); falso = r
  r.schedule(deadline: .now(), repeating: .milliseconds(20))
  r.setEventHandler {
    let n = 960; var m = [Float](repeating: 0, count: n * 18)
    for f in 0..<n {
      // Cada segundo, desde el tercero, el final de un bloque llega con audio de hace un anillo.
      let viejo = muestra > 144_000 && (muestra / n) % 50 == 7 && f >= n - 300 && ProcessInfo.processInfo.environment["SIN_FALLOS"] == nil
      let fase: Double = 2.0 * Double.pi * 100.37 * Double(muestra + f - (viejo ? 12000 : 0)) / 48000.0
      for c in 0..<18 { let y: Double = sin(fase * Double(c + 1)); m[f * 18 + c] = Float(y * 0.5) }
    }
    let t = Double(muestra); muestra += n
    if muestra == 96000 { muestra += 480 } // un hueco de 10 ms a los 2 s
    escritura.async { procesar(m, n, t) }
  }
  r.resume()
}
let e1 = simulado ? noErr : AudioDeviceCreateIOProcIDWithBlock(&proc, dev, nil) { _, entrada, t, _, _ in
  let bs = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: entrada))
  guard let b0 = bs.first, b0.mNumberChannels > 0 else { return }
  let n = Int(b0.mDataByteSize) / 4 / Int(b0.mNumberChannels)
  var m = [Float](repeating: 0, count: n * nCanales), base = 0
  for b in bs {
    let c = Int(b.mNumberChannels)
    if let p = b.mData?.assumingMemoryBound(to: Float.self) {
      if c == nCanales { m.withUnsafeMutableBufferPointer { $0.baseAddress!.update(from: p, count: n * c) } }
      else { for f in 0..<min(n, Int(b.mDataByteSize) / 4 / c) { for k in 0..<c { m[f * nCanales + base + k] = p[f * c + k] } } }
    }
    base += c
  }
  let tiempo = t.pointee.mSampleTime
  escritura.async { procesar(m, n, tiempo) }
}
guard e1 == noErr, simulado || AudioDeviceStart(dev, proc) == noErr else { fallo("inicio", "no se pudo abrir \(nombre(dev))") }
di(["inicio": simulado ? "SIMULADO" : nombre(dev), "canales": nCanales, "frecuencia": frec, "bloque": bloque, "anillos": anillos])

// ---- Una vez por segundo: a disco y estado
let reloj = DispatchSource.makeTimerSource(queue: escritura)
reloj.schedule(deadline: .now() + 1, repeating: 1)
reloj.setEventHandler {
  do { for w in wavs { try w.volcar() } } catch { terminar("disco"); return }
  let libre = (try? carpeta.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?.volumeAvailableCapacityForImportantUsage ?? 0
  di(["t": Double(frames) / frec, "pico": pico.map { Double($0) }, "huecos": huecos + viejos + silencios, "libre": libre])
  pico = [Float](repeating: 0, count: pistas.count)
  if Date().timeIntervalSince(ultimo) > 4 { terminar("sin audio") } // cable USB o consola desconectados
  else if libre > 0 && libre < 1_000_000_000 { terminar("disco lleno") }
}
reloj.resume()

var senales: [DispatchSourceSignal] = []
for s in [SIGINT, SIGTERM, SIGHUP] {
  signal(s, SIG_IGN)
  let f = DispatchSource.makeSignalSource(signal: s, queue: escritura); f.setEventHandler { terminar("ok") }; f.resume(); senales.append(f)
}
// Si el programa que lo lanzó desaparece, se cierra la entrada: se guarda y se sale.
Thread { while readLine() != nil {}; escritura.async { terminar("ok") } }.start()
dispatchMain()
