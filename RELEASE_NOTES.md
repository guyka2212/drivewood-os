# Drivewood 1.1.10

A security fix for DriveWood Link on computers. Please update.

## Fixed
- **A signed-out computer now refuses every connection.** If you signed out of DriveWood Link but left it running, another device on the same network could pretend to be one of your devices and send text or files to the computer, or ask to take control of it. Computers that are signed in to Link were not affected, and neither is the Android app.
- The update restarts Link by itself, so the fix works right away.

## Good to know
- As always, your files, apps, Settings choices, your own shortcuts and your Link sign-in all stay.
- No new installer this time: the 1.1.2 installer ISO installs Drivewood, and the built-in updater brings it to 1.1.10.

## Files in this release
- `drivewood-update-1.1.10.tar.gz` (+ `.sha256`): used by the built-in updater.
- `drivewood-link.apk`: DriveWood Link for Android (unchanged).
