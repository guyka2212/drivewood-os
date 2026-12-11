import QtQuick
import Quickshell
import Quickshell.Io

// Drivewood shell: Driftline (bar, with music and the system overview), Tide (Super menu),
// Shoreline (apps), Switcher (Alt + Tab) and the notification pop-ups.
ShellRoot {
  Variants {
    model: Quickshell.screens
    Bar {
      required property var modelData
      screen: modelData
      unread: notes.count
      onNotificationsRequested: { tide.close(); shoreline.close(); notes.toggleList() }
      onMenuRequested: tide.toggle()
      onAppsRequested: shoreline.toggle()
    }
  }

  Tide {
    id: tide
    onAppsRequested: { tide.close(); shoreline.show() }
  }

  Shoreline { id: shoreline }

  Switcher { id: switcher }

  Notifications { id: notes }

  IpcHandler {
    target: "drivewood"
    function menu(): void { shoreline.close(); tide.toggle() }
    function apps(): void { tide.close(); shoreline.toggle() }
    function close(): void { tide.close(); shoreline.close() }
    function switchNext(): void { tide.close(); shoreline.close(); switcher.step(1) }
    function switchPrev(): void { tide.close(); shoreline.close(); switcher.step(-1) }
    function switchDone(): void { switcher.done() }
    function debug(): string {
      var all = DesktopEntries.applications.values
      var sample = all.length ? (all[0].id + " noDisplay=" + all[0].noDisplay) : "none"
      return "visible=" + Theme.apps().length + " all=" + all.length + " hidden=" + Object.keys(Theme.hidden).length + " first=" + sample
    }
  }
}
