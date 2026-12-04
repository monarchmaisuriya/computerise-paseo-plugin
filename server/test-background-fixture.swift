import AppKit

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let window = NSWindow(contentRect: NSRect(x: 80, y: 100, width: 500, height: 400), styleMask: [.titled, .closable], backing: .buffered, defer: false)
window.title = "Computerise disposable background test"
window.isReleasedWhenClosed = false
let field = NSTextField(string: "scratch initial")
field.frame = NSRect(x: 30, y: 300, width: 400, height: 28)
field.setAccessibilityLabel("Scratch field")
window.contentView!.addSubview(field)
let checkbox = NSButton(checkboxWithTitle: "Scratch toggle", target: nil, action: nil)
checkbox.frame = NSRect(x: 30, y: 250, width: 300, height: 28)
window.contentView!.addSubview(checkbox)
let area = NSTextView(frame: NSRect(x: 30, y: 60, width: 400, height: 140))
area.string = "selected insertion"
area.setSelectedRange(NSRange(location: 0, length: 8))
window.contentView!.addSubview(area)
window.orderBack(nil)
app.run()
