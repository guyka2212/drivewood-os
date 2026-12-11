import QtQuick

// Back, play/pause and skip for one music player.
Row {
  id: buttons
  property var player: null
  property int size: 24
  spacing: size / 6

  Repeater {
    model: [
      { act: "prev", icon: "\u{F04AE}" },
      { act: "play", icon: "" },
      { act: "next", icon: "\u{F04AD}" }
    ]
    delegate: Rectangle {
      required property var modelData
      readonly property bool main: modelData.act === "play"
      readonly property bool usable: !!buttons.player && (modelData.act === "prev" ? buttons.player.canGoPrevious
                                     : modelData.act === "next" ? buttons.player.canGoNext : buttons.player.canTogglePlaying)
      width: buttons.size; height: buttons.size; radius: buttons.size / 2
      anchors.verticalCenter: parent.verticalCenter
      color: main ? (mouse.containsMouse ? Qt.lighter(Theme.accent, 1.15) : Theme.accent)
                  : (mouse.containsMouse ? Theme.a(Theme.accent, 0.2) : "transparent")
      opacity: usable ? 1 : 0.35
      Behavior on color { ColorAnimation { duration: 120 } }
      Text {
        anchors.centerIn: parent
        text: main ? (buttons.player && buttons.player.isPlaying ? "\u{F03E4}" : "\u{F040A}") : modelData.icon
        font { family: Theme.font; pixelSize: buttons.size * 0.55 }
        color: main ? Theme.bg : Theme.fg
      }
      MouseArea {
        id: mouse
        anchors.fill: parent
        hoverEnabled: true
        enabled: parent.usable
        cursorShape: Qt.PointingHandCursor
        onClicked: {
          if (modelData.act === "prev") buttons.player.previous()
          else if (modelData.act === "next") buttons.player.next()
          else buttons.player.togglePlaying()
        }
      }
    }
  }
}
