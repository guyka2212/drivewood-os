# Drivewood 1.1.12

DriveWood Link moves to its own account server.

## New
- **DriveWood Link 1.1.0** (computer and Android) now signs in through Drivewood's own account server instead of Supabase. Your account data (username, email, device list and history; never file contents) is now stored in Ireland.
- **Confirm your email:** after signing up, open the link in the email from DriveWood Link, then sign in.
- The **Privacy Policy** is updated to name the new providers (Vercel, Turso and Resend) and where they keep your data.

## Good to know
- **You need to sign up again in DriveWood Link**, once, on any device; then sign in with the same account on your other devices. Accounts from older versions don't carry over.
- Update the phone app too: install the new `drivewood-link.apk` over the old one. Older Link versions keep using the old service for a while, but can't see devices on the new one.
- Sending files and taking control work exactly as before: directly between your devices, encrypted.
- As always, your files, apps, Settings choices and your own shortcuts all stay.
- No new installer this time: the 1.1.2 installer ISO installs Drivewood, and the built-in updater brings it to 1.1.12.

## Files in this release
- `drivewood-update-1.1.12.tar.gz` (+ `.sha256`): used by the built-in updater.
- `drivewood-link.apk`: DriveWood Link 1.1.0 for Android.

# Drivewood 1.1.11

Notifications, music controls, a volume mixer and a system overview in the top bar, and Spotify comes preinstalled.

## New
- **Notifications** pop up just under the top bar with the app's icon, title and text. Each one hides by itself after 5 seconds (it waits while your pointer is on it). The **×** hides it; clicking anywhere else on it opens it.
- **Notifications you haven't opened** are kept: click the **tree** in the top-left corner to see them. A small dot on the tree means there are some. Click one to open it, × to remove it, or "Clear all". The app menu is still on the Super key, and right-clicking the tree still shows all apps.
- **Music in the top bar:** while something plays (Spotify, a browser, any music app) the bar shows the song with back, play/pause and skip buttons. Click the song name to see the album cover (when there is one) and a volume bar.
- **System overview:** click the CPU / memory bars for a panel with your processor, graphics, storage, network, memory and (on laptops) battery. Click a drive to switch drives. Click again or anywhere else to close it.
- **Spotify** comes preinstalled (it finishes setting itself up the first time you open it).
- **Volume and mixer:** click the volume in the top bar for a speaker button (mute / unmute), the main volume, and a mixer with every app that's playing sound, each with its own volume and mute. Middle-click the volume to mute quickly; right-click it, or "All sound settings", for every sound setting. The volume keys now use pamixer.

## Good to know
- The old notification program (mako) is removed by the update; the top bar shows notifications now.
- Temperatures show "—" on computers that don't report them (for example virtual machines).
- As always, your files, apps, Settings choices, your own shortcuts and your Link sign-in all stay.
- No new installer this time: the 1.1.2 installer ISO installs Drivewood, and the built-in updater brings it to 1.1.11.

## Files in this release
- `drivewood-update-1.1.11.tar.gz` (+ `.sha256`): used by the built-in updater.
- `drivewood-link.apk`: DriveWood Link for Android (unchanged).
