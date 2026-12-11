import QtQuick
import QtQuick.Layouts
import Quickshell
import Quickshell.Hyprland
import Quickshell.Services.Pipewire

// Opens under the volume in the bar: a speaker button (mute / unmute), the master volume,
// and a mixer with every app that is playing sound. Click outside to close.
PopupWindow {
  id: pop
  property var sink: null          // the default output
  property Item under: null
  property var barWindow: null     // clicks on the bar don't close it (the volume toggles it)

  // every app playing sound right now: playback streams (Quickshell counts them as sinks;
  // recording streams aren't). Their audio (volume, mute) is only loaded once they're
  // tracked, so filter on what is always known, and track them all.
  readonly property var streams: Pipewire.nodes.values.filter(function(n) {
    return n && n.isStream && n.isSink
  })
  PwObjectTracker { objects: pop.streams }
  readonly property var playing: streams.filter(function(n) { return !!n.audio })

  anchor.item: under
  anchor.edges: Edges.Bottom | Edges.Right
  anchor.gravity: Edges.Bottom | Edges.Left
  anchor.margins.top: 10
  implicitWidth: 340
  implicitHeight: card.implicitHeight
  color: "transparent"
  visible: false

  function toggle() {
    if (visible) { visible = false; return }
    anchor.updateAnchor()
    visible = true
  }

  // click outside to close: the grab can only start once the pop-up is on screen
  HyprlandFocusGrab {
    id: grab
    windows: pop.barWindow ? [pop, pop.barWindow] : [pop]
    onCleared: pop.visible = false
  }
  Timer { id: grabLater; interval: 80; onTriggered: grab.active = pop.visible }
  onVisibleChanged: { if (visible) grabLater.restart(); else grab.active = false }

  function nodeName(n) {
    if (!n) return ""
    var p = n.properties || {}
    return p["application.name"] || n.description || n.nickname || n.name || "App"
  }
  function nodeIcon(n) {
    var p = (n && n.properties) || {}
    var names = [p["application.icon-name"], p["application.process.binary"], p["application.name"]]
    for (var i = 0; i < names.length; i++) {
      if (!names[i]) continue
      var path = Quickshell.iconPath(String(names[i]).toLowerCase(), true)
      if (path) return path
    }
    return ""
  }

  // a volume bar for one node (output or app): click, drag or scroll
  component Slider: Item {
    id: sl
    property var node: null
    readonly property real vol: node && node.audio ? node.audio.volume : 0
    readonly property bool muted: node && node.audio ? node.audio.muted : false
    implicitHeight: 20
    Rectangle {
      anchors.verticalCenter: parent.verticalCenter
      width: parent.width; height: 6; radius: 3
      color: Qt.rgba(1, 1, 1, 0.1)
      Rectangle {
        width: parent.width * Math.min(1, sl.vol)
        height: parent.height; radius: 3
        color: sl.muted ? Theme.dim : Theme.accent
      }
    }
    Rectangle {
      x: (sl.width - width) * Math.min(1, sl.vol)
      anchors.verticalCenter: parent.verticalCenter
      width: 14; height: 14; radius: 7
      color: Theme.bright
      border.width: 2
      border.color: sl.muted ? Theme.dim : Theme.accent
    }
    MouseArea {
      anchors.fill: parent
      cursorShape: Qt.PointingHandCursor
      function set(x) {
        if (!sl.node || !sl.node.audio) return
        sl.node.audio.muted = false
        sl.node.audio.volume = Math.max(0, Math.min(1, x / sl.width))
      }
      onPressed: function(m) { set(m.x) }
      onPositionChanged: function(m) { if (pressed) set(m.x) }
      onWheel: function(w) {
        if (sl.node && sl.node.audio)
          sl.node.audio.volume = Math.max(0, Math.min(1, sl.node.audio.volume + (w.angleDelta.y > 0 ? 0.05 : -0.05)))
      }
    }
  }

  // a round mute / unmute button
  component MuteButton: Rectangle {
    id: mb
    property var node: null
    property int size: 32
    readonly property bool muted: node && node.audio ? node.audio.muted : false
    readonly property real vol: node && node.audio ? node.audio.volume : 0
    width: size; height: size; radius: size / 2
    color: muted ? Theme.a(Theme.red, mbMouse.containsMouse ? 0.3 : 0.2)
                 : Theme.a(Theme.accent, mbMouse.containsMouse ? 0.25 : 0.14)
    Behavior on color { ColorAnimation { duration: 120 } }
    Text {
      anchors.centerIn: parent
      text: mb.muted ? "\u{F075F}" : mb.vol > 0.5 ? "\u{F057E}" : mb.vol > 0 ? "\u{F0580}" : "\u{F057F}"
      font { family: Theme.font; pixelSize: Math.round(mb.size * 0.5) }
      color: mb.muted ? Theme.red : Theme.accent
    }
    MouseArea {
      id: mbMouse
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: if (mb.node && mb.node.audio) mb.node.audio.muted = !mb.node.audio.muted
    }
  }

  Rectangle {
    id: card
    width: parent.width
    implicitHeight: col.implicitHeight + 32
    radius: 18
    color: Theme.a(Theme.bg, 0.96)
    border.width: 1
    border.color: Theme.a(Theme.accent, 0.3)

    ColumnLayout {
      id: col
      anchors { left: parent.left; right: parent.right; top: parent.top; margins: 16 }
      spacing: 12

      // ---- master volume ----
      ColumnLayout {
        Layout.fillWidth: true
        spacing: 2
        Text {
          text: "Volume"
          font { family: Theme.font; pixelSize: 14; bold: true }
          color: Theme.bright
        }
        Text {
          Layout.fillWidth: true
          text: pop.sink ? (pop.sink.description || pop.sink.nickname || pop.sink.name || "") : "No speakers found"
          elide: Text.ElideRight
          font { family: Theme.font; pixelSize: 10 }
          color: Theme.dim
        }
      }

      RowLayout {
        Layout.fillWidth: true
        spacing: 12
        MuteButton { node: pop.sink; size: 40 }
        Slider { node: pop.sink; Layout.fillWidth: true }
        Text {
          Layout.preferredWidth: 38
          horizontalAlignment: Text.AlignRight
          text: pop.sink && pop.sink.audio ? Math.round(pop.sink.audio.volume * 100) + "%" : "—"
          font { family: Theme.font; pixelSize: 12; bold: true }
          color: pop.sink && pop.sink.audio && pop.sink.audio.muted ? Theme.dim : Theme.fg
        }
      }

      Rectangle { Layout.fillWidth: true; height: 1; color: Qt.rgba(1, 1, 1, 0.07) }

      // ---- mixer: one row per app ----
      Text {
        text: "Apps"
        font { family: Theme.font; pixelSize: 12; bold: true }
        color: Theme.fg
      }
      Text {
        visible: pop.playing.length === 0
        text: "No apps are playing sound"
        font { family: Theme.font; pixelSize: 11 }
        color: Theme.dim
      }
      Repeater {
        model: pop.playing
        delegate: RowLayout {
          required property var modelData
          Layout.fillWidth: true
          spacing: 10
          Rectangle {
            Layout.preferredWidth: 28; Layout.preferredHeight: 28
            radius: 8
            color: Theme.a(Theme.accent, 0.12)
            Image {
              id: appIcon
              anchors.fill: parent
              anchors.margins: 4
              source: pop.nodeIcon(modelData)
              sourceSize: Qt.size(48, 48)
              asynchronous: true
              visible: status === Image.Ready
            }
            Text {
              anchors.centerIn: parent
              visible: appIcon.status !== Image.Ready
              text: "\u{F075A}"
              font { family: Theme.font; pixelSize: 14 }
              color: Theme.accent
            }
          }
          ColumnLayout {
            Layout.fillWidth: true
            spacing: 0
            Text {
              Layout.fillWidth: true
              text: pop.nodeName(modelData)
              elide: Text.ElideRight
              font { family: Theme.font; pixelSize: 11; bold: true }
              color: Theme.bright
            }
            Slider { node: modelData; Layout.fillWidth: true }
          }
          MuteButton { node: modelData; size: 26 }
        }
      }

      Text {
        Layout.alignment: Qt.AlignHCenter
        text: "All sound settings"
        font { family: Theme.font; pixelSize: 11; underline: soundMouse.containsMouse }
        color: Theme.dim
        MouseArea {
          id: soundMouse
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          onClicked: { pop.visible = false; Theme.run("pavucontrol") }
        }
      }
    }
  }
}
