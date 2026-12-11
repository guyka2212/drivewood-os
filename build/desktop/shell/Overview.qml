import QtQuick
import QtQuick.Layouts
import QtQuick.Shapes
import Quickshell
import Quickshell.Io

import Quickshell.Hyprland

// System overview: click the CPU / memory bars in the bar to open it, click them again or
// anywhere outside to close it. CPU, graphics, storage, network, memory and battery.
PopupWindow {
  id: ov
  property var host: null         // the Bar it belongs to (for cpu %, memory and network history)

  anchor.window: host
  anchor.rect.x: host ? host.width - width : 0   // lined up with the bar's right end, under the bars
  anchor.rect.y: host ? host.height + 6 : 0
  implicitWidth: 820
  implicitHeight: grid.implicitHeight + 24
  color: "transparent"
  visible: false

  function toggle() {
    if (visible) { visible = false; return }
    info.running = true
    visible = true
  }

  // click outside to close (clicks on the bar pass, so the bars toggle it); the grab can
  // only start once the overview is on screen
  HyprlandFocusGrab {
    id: grab
    windows: ov.host ? [ov, ov.host] : [ov]
    onCleared: ov.visible = false
  }
  Timer { id: grabLater; interval: 80; onTriggered: grab.active = ov.visible }
  onVisibleChanged: { if (visible) grabLater.restart(); else grab.active = false }

  property var snap: null
  property int diskIndex: 0
  Process {
    id: info
    command: ["drivewood-sysinfo"]
    stdout: StdioCollector {
      onStreamFinished: { try { ov.snap = JSON.parse(text) } catch (e) {} }
    }
  }
  Timer { interval: 1500; repeat: true; running: ov.visible; onTriggered: info.running = true }

  readonly property var disk: snap && snap.disks && snap.disks.length ? snap.disks[Math.min(diskIndex, snap.disks.length - 1)] : null
  readonly property var battery: snap ? snap.battery : null

  function gib(b) { return (b / 1073741824).toFixed(1) }
  function rate(b) {
    if (b < 1024) return Math.round(b) + " B/s"
    if (b < 1048576) return (b / 1024).toFixed(1) + " KB/s"
    return (b / 1048576).toFixed(1) + " MB/s"
  }
  function size(b) {
    if (b < 1048576) return (b / 1024).toFixed(1) + "KB"
    if (b < 1073741824) return (b / 1048576).toFixed(1) + "MB"
    return (b / 1073741824).toFixed(2) + "GB"
  }

  // ---- small building blocks ----
  component Card: Rectangle {
    radius: 18
    color: Qt.rgba(1, 1, 1, 0.045)
    border.width: 1
    border.color: Qt.rgba(1, 1, 1, 0.06)
  }

  component Ring: Item {
    id: ring
    property real value: 0          // 0..1
    property real thickness: 6
    property color tint: Theme.accent
    property real sweep: 300        // gauge opening at the bottom
    Shape {
      anchors.fill: parent
      preferredRendererType: Shape.CurveRenderer
      ShapePath {
        strokeColor: Qt.rgba(1, 1, 1, 0.1)
        strokeWidth: ring.thickness
        fillColor: "transparent"
        capStyle: ShapePath.RoundCap
        PathAngleArc {
          centerX: ring.width / 2; centerY: ring.height / 2
          radiusX: ring.width / 2 - ring.thickness; radiusY: radiusX
          startAngle: 90 + (360 - ring.sweep) / 2; sweepAngle: ring.sweep
        }
      }
      ShapePath {
        strokeColor: ring.tint
        strokeWidth: ring.thickness
        fillColor: "transparent"
        capStyle: ShapePath.RoundCap
        PathAngleArc {
          centerX: ring.width / 2; centerY: ring.height / 2
          radiusX: ring.width / 2 - ring.thickness; radiusY: radiusX
          startAngle: 90 + (360 - ring.sweep) / 2
          sweepAngle: Math.max(0.5, ring.sweep * Math.max(0, Math.min(1, ring.value)))
          Behavior on sweepAngle { NumberAnimation { duration: 500; easing.type: Easing.OutCubic } }
        }
      }
    }
  }

  component Meter: Rectangle {      // a slim bar like the ones under CPU/GPU in the example
    property real value: 0
    property color tint: Theme.accent
    height: 6; radius: 3
    color: Qt.rgba(1, 1, 1, 0.08)
    Rectangle {
      width: Math.max(6, parent.width * Math.max(0, Math.min(1, parent.value)))
      height: parent.height; radius: 3
      color: parent.tint
      Behavior on width { NumberAnimation { duration: 500; easing.type: Easing.OutCubic } }
    }
  }

  component Chip: Item {            // CPU / GPU card
    id: chip
    property string icon
    property string title
    property string name
    property var usage: null        // 0..100 or null when unknown
    property var temp: null
    property color tint: Theme.accent
    RowLayout {
      anchors.fill: parent
      anchors.margins: 16
      spacing: 14
      Item {
        Layout.preferredWidth: 44; Layout.preferredHeight: 44
        Layout.alignment: Qt.AlignTop
        Ring { anchors.fill: parent; thickness: 3; sweep: 360; value: (chip.usage || 0) / 100; tint: chip.tint }
        Text { anchors.centerIn: parent; text: chip.icon; font { family: Theme.font; pixelSize: 17 }
          color: chip.tint }
      }
      ColumnLayout {
        Layout.fillWidth: true
        spacing: 3
        Text { text: chip.title; font { family: Theme.font; pixelSize: 16; bold: true }
          color: Theme.bright }
        Text { Layout.fillWidth: true; text: chip.name; elide: Text.ElideRight; font { family: Theme.font; pixelSize: 11 }
          color: Theme.dim }
        Item { Layout.fillHeight: true }
        Text {
          text: "\u{F050F} " + (chip.temp === null || chip.temp === undefined ? "—" : chip.temp + "°C")
          font { family: Theme.font; pixelSize: 12 }
          color: Theme.fg
        }
        Meter { Layout.fillWidth: true; value: (chip.temp || 0) / 100; tint: chip.temp > 80 ? Theme.red : chip.tint }
      }
      ColumnLayout {
        Layout.alignment: Qt.AlignTop
        spacing: 6
        Text { Layout.alignment: Qt.AlignHCenter; text: "Usage"; font { family: Theme.font; pixelSize: 11 }
          color: Theme.dim }
        Rectangle {
          Layout.preferredWidth: 66; Layout.preferredHeight: 66
          radius: 22
          rotation: 45
          color: Theme.a(chip.tint, 0.22)
          Text {
            anchors.centerIn: parent
            rotation: -45
            text: chip.usage === null || chip.usage === undefined ? "—" : Math.round(chip.usage) + "%"
            font { family: Theme.font; pixelSize: 17; bold: true }
            color: Theme.bright
          }
        }
      }
    }
  }

  Rectangle {
    anchors.fill: parent
    radius: 22
    color: Theme.a(Theme.bg, 0.95)
    border.width: 1
    border.color: Theme.a(Theme.accent, 0.25)

    RowLayout {
      id: grid
      anchors { left: parent.left; right: parent.right; top: parent.top; margins: 12 }
      spacing: 10

      ColumnLayout {
        Layout.fillWidth: true
        spacing: 10

        RowLayout {
          Layout.fillWidth: true
          spacing: 10
          // ---- row 1: CPU and graphics ----
          Card {
            Layout.fillWidth: true
            Layout.preferredHeight: 120
            Layout.preferredWidth: 300
            Chip {
              anchors.fill: parent
              icon: "\u{F0EE0}"; title: "CPU"; tint: Theme.accent
              name: ov.snap ? ov.snap.cpu.name : ""
              usage: ov.host ? ov.host.cpu * 100 : null
              temp: ov.snap ? ov.snap.cpu.temp : null
            }
          }
          Card {
            Layout.fillWidth: true
            Layout.preferredHeight: 120
            Layout.preferredWidth: 300
            Chip {
              anchors.fill: parent
              icon: "\u{F0379}"; title: "GPU"; tint: Theme.accent2
              name: ov.snap ? ov.snap.gpu.name : ""
              usage: ov.snap ? ov.snap.gpu.usage : null
              temp: ov.snap ? ov.snap.gpu.temp : null
            }
          }
        }

        RowLayout {
          Layout.fillWidth: true
          spacing: 10
          // ---- row 2: storage, network, memory ----
          Card {
            Layout.fillWidth: true
            Layout.preferredWidth: 300
            Layout.preferredHeight: 190
            RowLayout {
              anchors.fill: parent
              anchors.margins: 16
              spacing: 16
              Item {
                Layout.preferredWidth: 112; Layout.preferredHeight: 112
                Ring { anchors.fill: parent; thickness: 7; value: ov.disk ? ov.disk.used / ov.disk.total : 0; tint: Theme.accent }
                Column {
                  anchors.centerIn: parent
                  Text { anchors.horizontalCenter: parent.horizontalCenter; text: "\u{F02CA}"; font { family: Theme.font; pixelSize: 13 }
                    color: Theme.dim }
                  Text {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: ov.disk ? Math.round(ov.disk.used / ov.disk.total * 100) + "%" : "—"
                    font { family: Theme.font; pixelSize: 22; bold: true }
                    color: Theme.bright
                  }
                  Text { anchors.horizontalCenter: parent.horizontalCenter; text: "Used"; font { family: Theme.font; pixelSize: 11 }
                    color: Theme.dim }
                }
              }
              ColumnLayout {
                Layout.fillWidth: true
                spacing: 4
                Text { text: "Storage"; font { family: Theme.font; pixelSize: 16; bold: true }
                  color: Theme.bright }
                Text {
                  text: ov.disk ? ov.gib(ov.disk.used) + " / " + ov.gib(ov.disk.total) + " GiB" : ""
                  font { family: Theme.font; pixelSize: 13 }
                  color: Theme.fg
                }
                Text {
                  text: ov.disk ? ov.disk.mount : ""
                  font { family: Theme.font; pixelSize: 10 }
                  color: Theme.dim
                }
                Item { Layout.preferredHeight: 6 }
                // which disk: click to go to the next one
                Rectangle {
                  Layout.preferredWidth: diskRow.implicitWidth + 28
                  Layout.preferredHeight: 30
                  radius: 15
                  color: diskMouse.containsMouse ? Theme.a(Theme.accent, 0.22) : Theme.a(Theme.accent, 0.12)
                  Row {
                    id: diskRow
                    anchors.centerIn: parent
                    spacing: 8
                    Text { text: "\u{F01BC}"; font { family: Theme.font; pixelSize: 12 }
                      color: Theme.accent }
                    Text { text: ov.disk ? ov.disk.device : ""; font { family: Theme.font; pixelSize: 12 }
                      color: Theme.fg }
                    Text {
                      visible: ov.snap && ov.snap.disks.length > 1
                      text: "\u{F0140}"; font { family: Theme.font; pixelSize: 12 }
                        color: Theme.dim
                    }
                  }
                  MouseArea {
                    id: diskMouse
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onClicked: if (ov.snap && ov.snap.disks.length) ov.diskIndex = (ov.diskIndex + 1) % ov.snap.disks.length
                  }
                }
              }
            }
          }

          Card {
            Layout.fillWidth: true
            Layout.preferredWidth: 300
            Layout.preferredHeight: 190
            ColumnLayout {
              anchors.fill: parent
              anchors.margins: 16
              spacing: 6
              Row {
                spacing: 8
                Text { text: "\u{F04E1}"; font { family: Theme.font; pixelSize: 14 }
                  color: Theme.accent }
                Text { text: "Network"; font { family: Theme.font; pixelSize: 16; bold: true }
                  color: Theme.bright }
              }
              Canvas {
                id: graph
                Layout.fillWidth: true
                Layout.fillHeight: true
                readonly property var hist: ov.host ? ov.host.netHistory : []
                onHistChanged: requestPaint()
                onPaint: {
                  var c = getContext("2d")
                  c.reset()
                  var h = hist, n = h.length
                  if (n < 2) return
                  var peak = 1024
                  for (var i = 0; i < n; i++) peak = Math.max(peak, h[i].rx, h[i].tx)
                  function line(key, col, fill) {
                    c.beginPath()
                    for (var i = 0; i < n; i++) {
                      var x = width * i / (ov.host.historyLength - 1) + width * (ov.host.historyLength - n) / (ov.host.historyLength - 1)
                      var y = height - 2 - (height - 6) * h[i][key] / peak
                      if (i === 0) c.moveTo(x, y); else c.lineTo(x, y)
                    }
                    c.strokeStyle = col
                    c.lineWidth = 1.6
                    c.stroke()
                    if (fill) {
                      c.lineTo(width, height); c.lineTo(width * (ov.host.historyLength - n) / (ov.host.historyLength - 1), height)
                      c.closePath()
                      c.fillStyle = fill
                      c.fill()
                    }
                  }
                  line("rx", Theme.accent, Theme.a(Theme.accent, 0.15))
                  line("tx", Theme.accent2, null)
                }
              }
              GridLayout {
                Layout.fillWidth: true
                columns: 3
                rowSpacing: 2
                Text { text: "\u{F01DA}"; font { family: Theme.font; pixelSize: 12 }
                  color: Theme.accent }
                Text { Layout.fillWidth: true; text: "Download"; font { family: Theme.font; pixelSize: 12 }
                  color: Theme.fg }
                Text { text: ov.host ? ov.rate(ov.host.netRx) : ""; font { family: Theme.font; pixelSize: 12 }
                  color: Theme.accent }
                Text { text: "\u{F0552}"; font { family: Theme.font; pixelSize: 12 }
                  color: Theme.accent2 }
                Text { Layout.fillWidth: true; text: "Upload"; font { family: Theme.font; pixelSize: 12 }
                  color: Theme.fg }
                Text { text: ov.host ? ov.rate(ov.host.netTx) : ""; font { family: Theme.font; pixelSize: 12 }
                  color: Theme.accent2 }
                Text { text: "\u{F02DA}"; font { family: Theme.font; pixelSize: 12 }
                  color: Theme.dim }
                Text { Layout.fillWidth: true; text: "Since start"; font { family: Theme.font; pixelSize: 12 }
                  color: Theme.fg }
                Text {
                  text: ov.snap ? "↓" + ov.size(ov.snap.net.rx) + " ↑" + ov.size(ov.snap.net.tx) : ""
                  font { family: Theme.font; pixelSize: 11 }
                  color: Theme.dim
                }
              }
            }
          }

          Card {
            Layout.fillWidth: true
            Layout.preferredWidth: 200
            Layout.preferredHeight: 190
            ColumnLayout {
              anchors.fill: parent
              anchors.margins: 16
              spacing: 8
              Row {
                spacing: 8
                Text { text: "\u{F035B}"; font { family: Theme.font; pixelSize: 14 }
                  color: Theme.violet }
                Text { text: "Memory"; font { family: Theme.font; pixelSize: 16; bold: true }
                  color: Theme.bright }
              }
              Item {
                Layout.alignment: Qt.AlignHCenter
                Layout.preferredWidth: 100; Layout.preferredHeight: 100
                Ring { anchors.fill: parent; thickness: 7; value: ov.host ? ov.host.mem : 0; tint: Theme.violet }
                Column {
                  anchors.centerIn: parent
                  Text {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: ov.host ? Math.round(ov.host.mem * 100) + "%" : "—"
                    font { family: Theme.font; pixelSize: 20; bold: true }
                    color: Theme.bright
                  }
                  Text { anchors.horizontalCenter: parent.horizontalCenter; text: "Used"; font { family: Theme.font; pixelSize: 11 }
                    color: Theme.dim }
                }
              }
              Text {
                Layout.alignment: Qt.AlignHCenter
                text: ov.snap ? ov.gib(ov.snap.memory.used) + " / " + ov.gib(ov.snap.memory.total) + " GiB" : ""
                font { family: Theme.font; pixelSize: 12 }
                color: Theme.fg
              }
            }
          }
        }
      }

      // ---- battery: tall, on the right, only on laptops ----
      Card {
        visible: !!ov.battery
        Layout.fillHeight: true
        Layout.preferredWidth: 120
        clip: true
        readonly property int pct: ov.battery ? ov.battery.percent : 0
        readonly property bool charging: ov.battery ? ov.battery.status === "Charging" : false
        Rectangle {
          anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
          height: parent.height * parent.pct / 100
          radius: 18
          color: parent.pct <= 15 && !parent.charging ? Theme.a(Theme.red, 0.45) : Theme.a(Theme.accent, 0.35)
          Behavior on height { NumberAnimation { duration: 600; easing.type: Easing.OutCubic } }
        }
        Column {
          anchors { left: parent.left; top: parent.top; margins: 14 }
          spacing: 4
          Text { text: parent.parent.charging ? "\u{F0084}" : "\u{F0079}"; font { family: Theme.font; pixelSize: 20 }
            color: Theme.accent }
          Text { text: "Battery"; font { family: Theme.font; pixelSize: 13; bold: true }
            color: Theme.bright }
        }
        Column {
          anchors { right: parent.right; bottom: parent.bottom; margins: 14 }
          spacing: 0
          Text {
            anchors.right: parent.right
            readonly property var m: ov.battery ? ov.battery.minutes : null
            text: m === null || m === undefined ? (ov.battery ? ov.battery.status : "") : Math.floor(m / 60) + "h " + (m % 60) + "m"
            font { family: Theme.font; pixelSize: 11 }
            color: Theme.fg
          }
          Text {
            anchors.right: parent.right
            text: parent.parent.pct + "%"
            font { family: Theme.font; pixelSize: 26; bold: true }
            color: Theme.bright
          }
        }
      }
    }
  }
}
