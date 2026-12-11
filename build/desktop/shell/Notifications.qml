import QtQuick
import QtQuick.Layouts
import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import Quickshell.Services.Notifications

// Notifications: pop-ups just under the bar, plus a list of every notification you
// haven't opened yet (click the pine in the bar).
//  - a pop-up hides itself after 5 seconds (not while the pointer is on it); its × hides it.
//    Either way it stays in the list.
//  - clicking a notification (pop-up or list) opens it: the app's own action, or the app itself.
//  - in the list, × removes one and "Clear all" removes them all.
Scope {
  id: root

  readonly property int showFor: 5000
  readonly property int maxShown: 4
  property var byId: ({})
  readonly property int count: unread.count   // the bar shows a dot when this is above 0
  property bool listOpen: false

  ListModel { id: shown }   // pop-ups on screen: { nid, gen }, newest first
  ListModel { id: unread }  // not opened yet: { nid, gen }, newest first

  function toggleList() { listOpen = !listOpen }

  NotificationServer {
    id: server
    keepOnReload: false
    actionsSupported: true
    imageSupported: true
    bodySupported: true
    bodyMarkupSupported: false
    onNotification: function(n) {
      n.tracked = true
      var known = !!root.byId[n.id]
      root.byId[n.id] = n
      if (!known) n.closed.connect(function() { root.forget(n.id) })
      root.bump(unread, n.id, unread.count + 1000)
      root.bump(shown, n.id, root.maxShown)
    }
  }

  // put a notification at the top of a list (or refresh it if the app replaced it)
  function bump(model, id, max) {
    for (var i = 0; i < model.count; i++) {
      if (model.get(i).nid === id) { model.setProperty(i, "gen", model.get(i).gen + 1); return }
    }
    model.insert(0, { nid: id, gen: 0 })
    while (model.count > max) model.remove(model.count - 1)
  }

  function drop(model, id) {
    for (var i = 0; i < model.count; i++) if (model.get(i).nid === id) { model.remove(i); return }
  }

  // the notification is gone for good (opened, removed, or the app withdrew it)
  function forget(id) {
    drop(shown, id)
    drop(unread, id)
    delete root.byId[id]
  }

  function hidePopup(id) { drop(shown, id) }

  function clearAll() {
    var ids = []
    for (var i = 0; i < unread.count; i++) ids.push(unread.get(i).nid)
    ids.forEach(function(id) { var n = root.byId[id]; if (n) n.dismiss(); else root.forget(id) })
  }

  function open(n) {
    if (!n) return
    root.listOpen = false
    var acts = n.actions || []
    for (var i = 0; i < acts.length; i++) {
      if (acts[i].identifier === "default") { acts[i].invoke(); n.dismiss(); return }
    }
    if (n.desktopEntry) Theme.run("gtk-launch " + Theme.quote(n.desktopEntry + ".desktop"))
    else if (acts.length === 1) acts[0].invoke()
    n.dismiss()
  }

  // a picture the app sent (album cover, avatar) fills the square; an icon sits inside it
  function isPicture(n) {
    var img = String((n && n.image) || "")
    return img !== "" && img.indexOf("image://icon/") !== 0
  }

  // the image or icon the app sent, else its desktop entry's icon; "" shows the bell instead
  function iconSource(n) {
    if (!n) return ""
    var names = [String(n.image || ""), String(n.appIcon || ""), String(n.desktopEntry || "")]
    for (var i = 0; i < names.length; i++) {
      var icon = names[i]
      if (!icon) continue
      if (icon.indexOf("file://") === 0) return icon
      if (icon.charAt(0) === "/") return "file://" + icon
      if (icon.indexOf("image://icon/") === 0) icon = icon.substring(13)
      else if (icon.indexOf("image://") === 0) return icon
      var themed = Quickshell.iconPath(icon, true)
      if (themed) return themed
    }
    return ""
  }

  // the screen you're using
  readonly property var activeScreen: {
    var f = Hyprland.focusedMonitor
    var all = Quickshell.screens
    for (var i = 0; i < all.length; i++) if (f && all[i].name === f.name) return all[i]
    return all[0]
  }

  // ---- one notification card, used by the pop-ups and the list ----
  component NoteCard: Rectangle {
    id: card
    property var owner: null
    property var n: null
    property bool hovered: cardHover.hovered
    signal closeClicked()

    height: Math.max(64, content.implicitHeight + 24)
    radius: 16
    color: Theme.a(Theme.bg, 0.94)
    border.width: 1
    border.color: n && n.urgency === NotificationUrgency.Critical
                  ? Theme.a(Theme.red, 0.8) : Theme.a(Theme.accent, cardHover.hovered ? 0.55 : 0.28)
    Behavior on border.color { ColorAnimation { duration: 150 } }
    HoverHandler { id: cardHover }

    // clicking anywhere on the card (except ×) opens it
    MouseArea {
      anchors.fill: parent
      cursorShape: Qt.PointingHandCursor
      onClicked: card.owner.open(card.n)
    }

    RowLayout {
      id: content
      anchors { left: parent.left; right: parent.right; top: parent.top; margins: 12; rightMargin: 40 }
      spacing: 12

      Rectangle {
        Layout.alignment: Qt.AlignTop
        Layout.preferredWidth: 40; Layout.preferredHeight: 40
        radius: 12
        color: Theme.a(Theme.accent, 0.12)
        clip: true
        Image {
          id: icon
          anchors.fill: parent
          anchors.margins: card.owner.isPicture(card.n) ? 0 : 6
          source: card.owner.iconSource(card.n)
          sourceSize: Qt.size(80, 80)
          fillMode: Image.PreserveAspectCrop
          asynchronous: true
          visible: status === Image.Ready
        }
        Text {
          anchors.centerIn: parent
          visible: icon.status !== Image.Ready
          text: "\u{F009A}"
          font { family: Theme.font; pixelSize: 18 }
          color: Theme.accent
        }
      }

      ColumnLayout {
        Layout.fillWidth: true
        spacing: 2
        Text {
          Layout.fillWidth: true
          text: card.n ? (card.n.appName || "") : ""
          visible: text !== ""
          elide: Text.ElideRight
          font { family: Theme.font; pixelSize: 10 }
          color: Theme.dim
        }
        Text {
          Layout.fillWidth: true
          text: card.n ? (card.n.summary || card.n.appName || "") : ""
          textFormat: Text.PlainText
          elide: Text.ElideRight
          font { family: Theme.font; pixelSize: 13; bold: true }
          color: Theme.bright
        }
        Text {
          Layout.fillWidth: true
          text: card.n ? (card.n.body || "") : ""
          visible: text !== ""
          textFormat: Text.PlainText
          wrapMode: Text.Wrap
          maximumLineCount: 3
          elide: Text.ElideRight
          font { family: Theme.font; pixelSize: 11 }
          color: Theme.fg
        }
      }
    }

    Rectangle {
      anchors { top: parent.top; right: parent.right; margins: 10 }
      width: 24; height: 24; radius: 12
      color: closeMouse.containsMouse ? Theme.a(Theme.red, 0.22) : Qt.rgba(1, 1, 1, 0.06)
      Behavior on color { ColorAnimation { duration: 120 } }
      Text {
        anchors.centerIn: parent
        text: "\u{F0156}"
        font { family: Theme.font; pixelSize: 13 }
        color: closeMouse.containsMouse ? Theme.red : Theme.dim
      }
      MouseArea {
        id: closeMouse
        anchors.fill: parent
        anchors.margins: -4
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: card.closeClicked()
      }
    }
  }

  // ---------------- pop-ups ----------------
  PanelWindow {
    id: popups
    visible: shown.count > 0 && !root.listOpen
    screen: root.activeScreen
    anchors.top: true
    margins.top: 54           // under the bar (8 gap + 38 bar + 8)
    exclusionMode: ExclusionMode.Ignore
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.namespace: "drivewood-notifications"
    color: "transparent"
    implicitWidth: 400
    implicitHeight: Math.max(1, popList.implicitHeight)

    Column {
      id: popList
      width: parent.width
      spacing: 8

      Repeater {
        model: shown
        delegate: Item {
          id: pop
          required property int nid
          required property int gen
          readonly property var n: (gen, root.byId[nid] || null)  // gen: re-read when the app replaces it
          width: popList.width
          height: card.height
          property real appear: 0
          opacity: appear
          transform: Translate { y: (1 - pop.appear) * -14 }
          Component.onCompleted: appear = 1
          Behavior on appear { NumberAnimation { duration: 220; easing.type: Easing.OutCubic } }

          NoteCard {
            id: card
            width: parent.width
            owner: root
            n: pop.n
            onCloseClicked: root.hidePopup(pop.nid)
            // while the pointer is on it, it stays; leaving starts the 5 seconds again
            onHoveredChanged: { if (hovered) { drain.stop(); prog.value = 1 } else drain.restart() }
          }

          Timer {
            id: life
            interval: root.showFor
            running: !card.hovered
            onTriggered: root.hidePopup(pop.nid)
          }
          onGenChanged: { life.restart(); if (!card.hovered) drain.restart() }

          // time left before it hides
          Rectangle {
            anchors { left: card.left; bottom: card.bottom; leftMargin: 16; bottomMargin: 6 }
            height: 2; radius: 1
            color: Theme.a(Theme.accent, 0.5)
            width: (card.width - 32) * prog.value
            QtObject { id: prog; property real value: 1 }
            NumberAnimation {
              id: drain
              target: prog; property: "value"; from: 1; to: 0; duration: root.showFor
              running: true
            }
          }
        }
      }
    }
  }

  // ---------------- the list (click the pine) ----------------
  PanelWindow {
    id: listWin
    visible: root.listOpen
    screen: root.activeScreen
    anchors { top: true; left: true }
    margins { top: 54; left: 10 }
    exclusionMode: ExclusionMode.Ignore
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.namespace: "drivewood-notification-list"
    color: "transparent"
    implicitWidth: 400
    implicitHeight: panel.height

    // click outside to close: the grab can only start once the list is on screen
    HyprlandFocusGrab {
      id: grab
      windows: [listWin]
      onCleared: root.listOpen = false
    }
    Timer { id: grabLater; interval: 80; onTriggered: grab.active = root.listOpen }
    onVisibleChanged: { if (visible) grabLater.restart(); else grab.active = false }

    Rectangle {
      id: panel
      width: parent.width
      height: Math.min(header.height + 34 + (unread.count ? Math.min(noteList.contentHeight, 560) : empty.height), 660)
      radius: 20
      color: Theme.a(Theme.bg, 0.96)
      border.width: 1
      border.color: Theme.a(Theme.accent, 0.3)

      RowLayout {
        id: header
        anchors { left: parent.left; right: parent.right; top: parent.top; margins: 14 }
        height: 28
        Text {
          text: "\u{F009A}"
          font { family: Theme.font; pixelSize: 15 }
          color: Theme.accent
        }
        Text {
          Layout.fillWidth: true
          text: unread.count ? "Notifications (" + unread.count + ")" : "Notifications"
          font { family: Theme.font; pixelSize: 14; bold: true }
          color: Theme.bright
        }
        Rectangle {
          visible: unread.count > 0
          Layout.preferredWidth: clearText.implicitWidth + 20
          Layout.preferredHeight: 26
          radius: 13
          color: clearMouse.containsMouse ? Theme.a(Theme.red, 0.22) : Qt.rgba(1, 1, 1, 0.06)
          Text {
            id: clearText
            anchors.centerIn: parent
            text: "Clear all"
            font { family: Theme.font; pixelSize: 11 }
            color: clearMouse.containsMouse ? Theme.red : Theme.fg
          }
          MouseArea {
            id: clearMouse
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: root.clearAll()
          }
        }
      }

      Column {
        id: empty
        visible: unread.count === 0
        anchors { top: header.bottom; horizontalCenter: parent.horizontalCenter; topMargin: 18 }
        bottomPadding: 22
        spacing: 6
        Text {
          anchors.horizontalCenter: parent.horizontalCenter
          text: "\u{F009B}"
          font { family: Theme.font; pixelSize: 26 }
          color: Theme.dim
        }
        Text {
          anchors.horizontalCenter: parent.horizontalCenter
          text: "All caught up"
          font { family: Theme.font; pixelSize: 12 }
          color: Theme.dim
        }
      }

      ListView {
        id: noteList
        visible: unread.count > 0
        anchors { left: parent.left; right: parent.right; top: header.bottom; bottom: parent.bottom; margins: 10; topMargin: 10 }
        clip: true
        spacing: 8
        model: unread
        boundsBehavior: Flickable.StopAtBounds
        delegate: NoteCard {
          required property int nid
          required property int gen
          width: noteList.width
          owner: root
          n: (gen, root.byId[nid] || null)
          onCloseClicked: { if (n) n.dismiss(); else root.forget(nid) }
        }
      }
    }
  }
}
