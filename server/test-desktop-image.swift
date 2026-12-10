import AppKit

let image = NSImage(size: NSSize(width: 600, height: 160))
image.lockFocus()
NSColor.white.setFill()
NSRect(x: 0, y: 0, width: 600, height: 160).fill()
let mode = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "text"
if mode != "blank" {
    ("Computerise trial 2468" as NSString).draw(at: NSPoint(x: 20, y: 70), withAttributes: [.font: NSFont.systemFont(ofSize: 36), .foregroundColor: NSColor.black])
}
if mode == "duplicate" {
    ("Computerise trial 2468" as NSString).draw(at: NSPoint(x: 20, y: 20), withAttributes: [.font: NSFont.systemFont(ofSize: 36), .foregroundColor: NSColor.black])
}
image.unlockFocus()
let bitmap = NSBitmapImageRep(data: image.tiffRepresentation!)!
let encoding: NSBitmapImageRep.FileType = mode == "jpeg" ? .jpeg : .png
try bitmap.representation(using: encoding, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
