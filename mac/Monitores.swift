// App de Mac de Monitores XR18: vive en la barra de menús, arranca el servidor (servicio.js con su propio Node.js) y lo mantiene.
// La crea herramientas/empaquetar-mac.js. Datos: ~/Library/Application Support/XR18Web.
// Para pruebas: --datos CARPETA --pin 123456 --nombre red --puerto 8097 --sin-inicio --sin-ventanas
import AppKit
import ServiceManagement

let es = (Locale.preferredLanguages.first ?? "es").hasPrefix("es")
func L(_ a: String, _ b: String) -> String { es ? a : b }
func opcion(_ n: String) -> String? { let a = CommandLine.arguments; guard let i = a.firstIndex(of: n), i + 1 < a.count else { return nil }; return a[i + 1] }
let SIN_VENTANAS = CommandLine.arguments.contains("--sin-ventanas")
let F = FileManager.default
let DATOS = opcion("--datos").map { URL(fileURLWithPath: $0) } ?? F.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("XR18Web")
let APP = DATOS.appendingPathComponent("app"), CONFIG = DATOS.appendingPathComponent("config.json"), RECURSOS = Bundle.main.resourceURL!

func versionDe(_ carpeta: URL) -> String? {
  guard let d = try? Data(contentsOf: carpeta.appendingPathComponent("package.json")), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return nil }
  return j["version"] as? String
}
func leerConfig() -> [String: Any]? { (try? Data(contentsOf: CONFIG)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } }
func guardarConfig(_ c: [String: Any]) throws { // el PIN va dentro: solo lo puede leer este usuario
  try JSONSerialization.data(withJSONObject: c, options: [.prettyPrinted, .sortedKeys]).write(to: CONFIG, options: .atomic)
  try F.setAttributes([.posixPermissions: 0o600], ofItemAtPath: CONFIG.path)
}
func pinVale(_ p: String) -> Bool { p.range(of: "^[0-9]{4,8}$", options: .regularExpression) != nil && p != "1234" }
func nombreVale(_ n: String) -> Bool { n.range(of: "^[a-z0-9-]{1,40}$", options: .regularExpression) != nil }

final class Delegado: NSObject, NSApplicationDelegate, NSMenuDelegate {
  var barra: NSStatusItem!, servicio: Process?, entrada: Pipe?, actividad: NSObjectProtocol?, saliendo = false, puerto = 0, direccion = "", estado = L("Arrancando…", "Starting…"), reloj: Timer?, abrirAlListo = false, arranque = Date()

  func applicationDidFinishLaunching(_ n: Notification) {
    let otras = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "").filter { $0.processIdentifier != getpid() }
    if let o = otras.first, opcion("--datos") == nil { o.activate(); NSApp.terminate(nil); return }
    // Abierta desde Descargas o desde el ZIP, macOS la ejecuta en una carpeta temporal: primero, a Aplicaciones.
    if opcion("--datos") == nil && !Bundle.main.bundlePath.contains("/Applications/") {
      _ = aviso(L("Mueve la app a Aplicaciones", "Move the app to Applications"), L("Arrastra «Monitores XR18» a la carpeta Aplicaciones y ábrela desde ahí. Así puede arrancar sola con el Mac.", "Drag “Monitores XR18” to your Applications folder and open it from there. That lets it start with your Mac."), [L("Entendido", "OK")])
      NSApp.terminate(nil); return
    }
    do { try preparar() } catch {
      _ = aviso(L("No se pudo preparar la app", "The app could not be set up"), error.localizedDescription, [L("Cerrar", "Close")]); NSApp.terminate(nil); return
    }
    barra = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    barra.button?.image = NSImage(systemSymbolName: "slider.vertical.3", accessibilityDescription: "Monitores XR18")
    barra.menu = NSMenu(); barra.menu?.delegate = self
    // El Mac no se duerme solo mientras el servidor funciona (la pantalla sí puede apagarse).
    actividad = ProcessInfo.processInfo.beginActivity(options: [.idleSystemSleepDisabled, .suddenTerminationDisabled, .automaticTerminationDisabled], reason: "Servidor de Monitores XR18")
    lanzar()
    reloj = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.consultar() }
  }
  func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool { abrirServidor(); return false }
  func applicationWillTerminate(_ n: Notification) { parar() }

  // Copia la app a la carpeta de datos (ahí se actualiza sola desde GitHub) si no está o si esta trae una versión más nueva.
  func preparar() throws {
    try F.createDirectory(at: DATOS, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let trae = RECURSOS.appendingPathComponent("app"), hay = versionDe(APP), nueva = versionDe(trae) ?? "0"
    if hay == nil || nueva.compare(hay!, options: .numeric) == .orderedDescending {
      let tmp = DATOS.appendingPathComponent("app.nueva"); try? F.removeItem(at: tmp); try F.copyItem(at: trae, to: tmp)
      if F.fileExists(atPath: APP.path) { _ = try F.replaceItemAt(APP, withItemAt: tmp) } else { try F.moveItem(at: tmp, to: APP) }
      try? F.removeItem(at: DATOS.appendingPathComponent("version-anterior"))
    }
    if leerConfig() == nil {
      if F.fileExists(atPath: CONFIG.path) { throw NSError(domain: "XR18", code: 1, userInfo: [NSLocalizedDescriptionKey: L("config.json está dañado: \(CONFIG.path)", "config.json is damaged: \(CONFIG.path)")]) }
      var c = (try JSONSerialization.jsonObject(with: Data(contentsOf: APP.appendingPathComponent("config.ejemplo.json"))) as? [String: Any]) ?? [:]
      let r = preguntar(primera: true, nombre: opcion("--nombre") ?? "mezcla")
      guard let r else { exit(0) }
      c["pinTecnico"] = r.pin; c["nombreRed"] = r.nombre; c["puertoWeb"] = Int(opcion("--puerto") ?? "80") // sin «:8080» en la dirección
      try guardarConfig(c); alInicio(r.inicio); abrirAlListo = true
    }
  }

  func preguntar(primera: Bool, nombre: String) -> (pin: String, nombre: String, inicio: Bool)? {
    if let p = opcion("--pin"), pinVale(p) { return (p, nombre, false) }
    let pin = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24)), red = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24)), ini = NSButton(checkboxWithTitle: L("Arrancar al iniciar sesión en este Mac", "Start when I log in to this Mac"), target: nil, action: nil)
    red.stringValue = nombre; ini.state = .on
    let et = { (t: String) -> NSTextField in let e = NSTextField(wrappingLabelWithString: t); e.preferredMaxLayoutWidth = 300; return e }
    let v = NSStackView(views: [et(L("PIN del técnico (de 4 a 8 cifras; mejor 6 o más)", "Engineer’s PIN (4 to 8 digits; 6 or more is better)")), pin] + (primera ? [et(L("Nombre en la red: los músicos entrarán en NOMBRE.local", "Network name: musicians will open NAME.local")), red, ini] : []))
    v.orientation = .vertical; v.alignment = .leading; v.spacing = 8; if primera { v.setCustomSpacing(16, after: pin); v.setCustomSpacing(16, after: red) }
    for c in [pin, red] { c.widthAnchor.constraint(equalToConstant: 300).isActive = true }
    v.frame = NSRect(origin: .zero, size: v.fittingSize)
    var error = ""
    while true {
      let a = NSAlert(); a.messageText = primera ? L("Preparar Monitores XR18", "Set up XR18 Monitors") : L("Cambiar el PIN del técnico", "Change the engineer’s PIN")
      a.informativeText = error.isEmpty && primera ? L("Este Mac tiene que estar en la misma red que la consola. Si macOS pide permiso para la red local, acéptalo.", "This Mac has to be on the same network as the console. If macOS asks for local network access, allow it.") : error
      a.accessoryView = v; a.addButton(withTitle: primera ? L("Empezar", "Start") : L("Guardar", "Save")); a.addButton(withTitle: L("Cancelar", "Cancel")); a.window.initialFirstResponder = pin
      NSApp.activate(ignoringOtherApps: true)
      if a.runModal() != .alertFirstButtonReturn { return nil }
      let p = pin.stringValue.trimmingCharacters(in: .whitespaces), n = red.stringValue.trimmingCharacters(in: .whitespaces).lowercased()
      if !pinVale(p) { error = L("El PIN debe tener de 4 a 8 cifras y no puede ser 1234.", "The PIN must have 4 to 8 digits and can’t be 1234.") }
      else if !nombreVale(n) { error = L("El nombre solo puede llevar letras sin acento, números y guiones.", "The name can only have plain letters, numbers and hyphens.") }
      else { return (p, n, ini.state == .on) }
    }
  }
  func aviso(_ t: String, _ x: String, _ b: [String]) -> Int {
    if SIN_VENTANAS { print(t, x); return 0 }
    let a = NSAlert(); a.messageText = t; a.informativeText = x; b.forEach { a.addButton(withTitle: $0) }; NSApp.activate(ignoringOtherApps: true)
    return a.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
  }
  func alInicio(_ si: Bool) {
    if CommandLine.arguments.contains("--sin-inicio") { return }
    do { if si { try SMAppService.mainApp.register() } else if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } }
    catch { _ = aviso(L("No se pudo cambiar el arranque automático", "Automatic start could not be changed"), L("Añádela a mano en Ajustes del Sistema → General → Ítems de inicio.", "Add it by hand in System Settings → General → Login Items.") + "\n\n" + error.localizedDescription, [L("Entendido", "OK")]) }
  }

  // ---- Servidor
  func lanzar() {
    let p = Process(), e = Pipe(); p.executableURL = RECURSOS.appendingPathComponent("node"); p.arguments = [APP.appendingPathComponent("servicio.js").path, "--datos", DATOS.path]; p.currentDirectoryURL = DATOS
    var env = ProcessInfo.processInfo.environment; env["XR_PADRE"] = "1"; env["XR_GRABADOR"] = RECURSOS.appendingPathComponent("grabador-usb").path; p.environment = env // XR_PADRE: si esta app se cierra, el servidor también
    p.standardInput = e; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
    p.terminationHandler = { [weak self] _ in DispatchQueue.main.asyncAfter(deadline: .now() + 2) { guard let s = self, !s.saliendo, s.servicio === p else { return }; s.lanzar() } }
    do { try p.run(); servicio = p; entrada = e; arranque = Date() } catch { estado = L("No arranca: ", "Not starting: ") + error.localizedDescription }
  }
  func parar() {
    saliendo = true; guard let p = servicio, p.isRunning else { return }
    p.terminate(); let t = Date(); while p.isRunning && Date().timeIntervalSince(t) < 4 { usleep(50_000) }
    if p.isRunning { kill(p.processIdentifier, SIGKILL) }
  }
  func consultar() {
    let pedido = (leerConfig()?["puertoWeb"] as? Int) ?? 80
    for p in Set([pedido, 8099]) {
      var r = URLRequest(url: URL(string: "http://127.0.0.1:\(p)/api/servidor")!); r.timeoutInterval = 1.5
      URLSession.shared.dataTask(with: r) { [weak self] d, _, _ in
        guard let d, let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let dir = j["direcciones"] as? [String: Any] else { return }
        DispatchQueue.main.async {
          guard let s = self else { return }
          s.puerto = (j["puerto"] as? Int) ?? p; let ips = dir["ips"] as? [[String: Any]]
          s.direccion = (dir["nombre"] as? String) ?? (ips?.first?["url"] as? String) ?? "http://localhost\(s.sufijo)"
          let con = ((j["consola"] as? [String: Any])?["conectada"] as? Bool) ?? false
          s.estado = con ? L("Consola conectada", "Console connected") : L("Buscando la consola…", "Looking for the console…")
          if s.abrirAlListo { s.abrirAlListo = false; if !SIN_VENTANAS { s.abrirServidor() } }
        }
      }.resume()
    }
  }
  var sufijo: String { puerto == 80 || puerto == 0 ? "" : ":\(puerto)" }

  // ---- Menú
  func menuNeedsUpdate(_ m: NSMenu) {
    m.removeAllItems()
    let pon = { (t: String, a: Selector?, k: String) in let i = NSMenuItem(title: t, action: a, keyEquivalent: k); i.target = self; m.addItem(i) }
    pon("Monitores XR18 \(versionDe(APP) ?? "")", nil, ""); pon(estado, nil, "")
    if !direccion.isEmpty { pon(L("Copiar la dirección de los músicos: ", "Copy the musicians’ address: ") + direccion.replacingOccurrences(of: "http://", with: ""), #selector(copiar), "") }
    m.addItem(.separator())
    pon(L("Vista del servidor (dirección y código QR)", "Server view (address and QR code)"), #selector(abrirServidor), "s"); pon(L("Vista del técnico", "Engineer view"), #selector(abrirTecnico), "t")
    m.addItem(.separator())
    pon(L("Cambiar el PIN…", "Change the PIN…"), #selector(cambiarPin), ""); pon(L("Arrancar al iniciar sesión", "Start at login"), #selector(cambiarInicio), ""); m.items.last?.state = SMAppService.mainApp.status == .enabled ? .on : .off
    pon(L("Abrir la carpeta de datos y grabaciones", "Open the data and recordings folder"), #selector(abrirCarpeta), "")
    m.addItem(.separator()); pon(L("Salir y parar el servidor", "Quit and stop the server"), #selector(salir), "q")
  }
  @objc func copiar() { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(direccion + "/", forType: .string) }
  @objc func abrirServidor() { NSWorkspace.shared.open(URL(string: "http://localhost\(sufijo)/servidor")!) }
  @objc func abrirTecnico() { NSWorkspace.shared.open(URL(string: "http://localhost\(sufijo)/tecnico")!) }
  @objc func abrirCarpeta() { NSWorkspace.shared.open(DATOS) }
  @objc func cambiarInicio() { alInicio(SMAppService.mainApp.status != .enabled) }
  @objc func cambiarPin() {
    guard var c = leerConfig(), let r = preguntar(primera: false, nombre: (c["nombreRed"] as? String).flatMap { nombreVale($0) ? $0 : nil } ?? "mezcla") else { return }
    c["pinTecnico"] = r.pin
    do { try guardarConfig(c); servicio?.terminate() } catch { _ = aviso(L("No se pudo guardar el PIN", "The PIN could not be saved"), error.localizedDescription, [L("Cerrar", "Close")]) } // vuelve a arrancar solo con el PIN nuevo
  }
  @objc func salir() {
    if aviso(L("¿Parar el servidor?", "Stop the server?"), L("Los móviles se quedarán sin control. La consola sigue sonando con la última mezcla.", "Phones will lose control. The console keeps playing with the last mix."), [L("Salir y parar", "Quit and stop"), L("Cancelar", "Cancel")]) == 0 { NSApp.terminate(nil) }
  }
}

setvbuf(stdout, nil, _IONBF, 0)
let app = NSApplication.shared, delegado = Delegado()
signal(SIGTERM, SIG_IGN); let fin = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main); fin.setEventHandler { NSApp.terminate(nil) }; fin.resume()
app.delegate = delegado; app.setActivationPolicy(.accessory); app.run()
