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
let longField = NSTextField(string: String(repeating: "x", count: 3000) + "end")
longField.frame = NSRect(x: 30, y: 210, width: 400, height: 28)
longField.setAccessibilityLabel("Long field")
window.contentView!.addSubview(longField)
let stepper = NSStepper(frame: NSRect(x: 450, y: 250, width: 20, height: 28))
stepper.minValue = 0
stepper.maxValue = 10
stepper.integerValue = 0
stepper.setAccessibilityLabel("Scratch increment")
window.contentView!.addSubview(stepper)
let menu = NSMenu(title: "Fixture")
let item = NSMenuItem(title: "Fixture", action: nil, keyEquivalent: "")
let submenu = NSMenu(title: "Fixture")
submenu.addItem(NSMenuItem(title: "Sample menu action", action: nil, keyEquivalent: ""))
item.submenu = submenu
menu.addItem(item)
app.mainMenu = menu
window.orderBack(nil)
app.run()
