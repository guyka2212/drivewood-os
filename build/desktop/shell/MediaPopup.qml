import QtQuick
import QtQuick.Layouts
import Quickshell
import Quickshell.Hyprland

// Opens under the song name in the bar: album cover (only when the song has one),
// song, artist, the buttons again and a volume bar. Click outside to close.
PopupWindow {
  id: pop
  property var player: null
  property var sink: null
  property Item under: null

  anchor.item: under
  anchor.edges: Edges.Bottom
  anchor.gravity: Edges.Bottom
  anchor.margins.top: 10
  implicitWidth: 300
  implicitHeight: card.implicitHeight
  color: "transparent"
  visible: false

  function toggle() {
    if (visible) { visible = false; return }
    anchor.updateAnchor()
    visible = true
  }

  property var barWindow: null   // clicks on the bar don't close it (the song name toggles it)

  // click outside to close: the grab can only start once the pop-up is on screen
  HyprlandFocusGrab {
    id: grab
    windows: pop.barWindow ? [pop, pop.barWindow] : [pop]
    onCleared: pop.visible = false
  }
  Timer { id: grabLater; interval: 80; onTriggered: grab.active = pop.visible }
  onVisibleChanged: { if (visible) grabLater.restart(); else grab.active = false }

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

      // the cover: only shown when there is one and it loaded
      Rectangle {
        Layout.fillWidth: true
        Layout.preferredHeight: width
        visible: art.status === Image.Ready
        radius: 12
        color: "transparent"
        clip: true
        Image {
          id: art
          anchors.fill: parent
          source: pop.player ? (pop.player.trackArtUrl || "") : ""
          sourceSize: Qt.size(536, 536)
          fillMode: Image.PreserveAspectCrop
          asynchronous: true
          cache: true
        }
      }

      ColumnLayout {
        Layout.fillWidth: true
        spacing: 2
        Text {
          Layout.fillWidth: true
          text: pop.player ? (pop.player.trackTitle || "Nothing playing") : "Nothing playing"
          elide: Text.ElideRight
          font { family: Theme.font; pixelSize: 15; bold: true }
          color: Theme.bright
        }
        Text {
          Layout.fillWidth: true
          text: pop.player ? [pop.player.trackArtist, pop.player.trackAlbum].filter(function(s) { return !!s }).join(" · ") : ""
          visible: text !== ""
          elide: Text.ElideRight
          font { family: Theme.font; pixelSize: 12 }
          color: Theme.dim
        }
        Text {
          Layout.fillWidth: true
          text: pop.player ? (pop.player.identity || "") : ""
          visible: text !== ""
          font { family: Theme.font; pixelSize: 10 }
          color: Theme.a(Theme.accent, 0.8)
        }
      }

      MediaButtons {
        Layout.alignment: Qt.AlignHCenter
        player: pop.player
        size: 36
      }

      // volume: drag or scroll
      RowLayout {
        Layout.fillWidth: true
        spacing: 10
        readonly property real vol: pop.sink && pop.sink.audio ? pop.sink.audio.volume : 0
        readonly property bool muted: pop.sink && pop.sink.audio ? pop.sink.audio.muted : false
        Text {
          text: parent.muted ? "\u{F075F}" : parent.vol > 0.5 ? "\u{F057E}" : "\u{F0580}"
          font { family: Theme.font; pixelSize: 16 }
          color: parent.muted ? Theme.red : Theme.accent
          MouseArea {
            anchors.fill: parent
            anchors.margins: -4
            cursorShape: Qt.PointingHandCursor
            onClicked: if (pop.sink && pop.sink.audio) pop.sink.audio.muted = !pop.sink.audio.muted
          }
        }
        Item {
          id: track
          Layout.fillWidth: true
          height: 20
          Rectangle {
            anchors.verticalCenter: parent.verticalCenter
            width: parent.width; height: 6; radius: 3
            color: Qt.rgba(1, 1, 1, 0.1)
            Rectangle {
              width: parent.width * Math.min(1, track.parent.vol)
              height: parent.height; radius: 3
              color: track.parent.muted ? Theme.dim : Theme.accent
            }
          }
          Rectangle {
            x: (track.width - width) * Math.min(1, track.parent.vol)
            anchors.verticalCenter: parent.verticalCenter
            width: 14; height: 14; radius: 7
            color: Theme.bright
            border.width: 2
            border.color: Theme.accent
          }
          MouseArea {
            anchors.fill: parent
            cursorShape: Qt.PointingHandCursor
            function set(x) {
              if (!pop.sink || !pop.sink.audio) return
              pop.sink.audio.muted = false
              pop.sink.audio.volume = Math.max(0, Math.min(1, x / track.width))
            }
            onPressed: function(m) { set(m.x) }
            onPositionChanged: function(m) { if (pressed) set(m.x) }
            onWheel: function(w) {
              if (pop.sink && pop.sink.audio)
                pop.sink.audio.volume = Math.max(0, Math.min(1, pop.sink.audio.volume + (w.angleDelta.y > 0 ? 0.05 : -0.05)))
            }
          }
        }
        Text {
          Layout.preferredWidth: 34
          horizontalAlignment: Text.AlignRight
          text: Math.round(parent.vol * 100) + "%"
          font { family: Theme.font; pixelSize: 11 }
          color: Theme.dim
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
