# Beaver · Google Drive setup

Beaver works offline. **Settings → Backups** adds optional encrypted snapshots of saved Markdown and checklist progress. The same panel opens from the local storage indicator. Uploads and imports are manual. A backup never includes the device vault, API keys, voice recordings, app preferences, chat history or unsaved edits.

## Connect the first device

1. Open **Set up a new bridge → Generate private codes** in Beaver. Save the pairing code in your password manager. You need it on each device. Check the box once you have saved it.
2. Create a separate [Apps Script project](https://script.google.com/) for Beaver under your Google account. Leave the Moose project alone. Show the manifest in Project Settings. Copy [Code.gs](Code.gs) and [appsscript.json](appsscript.json) from the Beaver panel into the matching files in the editor, then save.
3. Add the script property `BEAVER_SIGNING_KEY` in Project Settings. Use the generated signing key here. Keep the pairing code out of Apps Script. Keep both codes and the deployment address out of Git, chat and screenshots.
4. Select `setup` and run it once. Review Google's permissions. The project uses the [Drive advanced service](https://developers.google.com/apps-script/guides/services/advanced), per-file Drive access and external requests for downloads from the Drive files endpoint. The default Apps Script cloud project is sufficient.
5. Select **Deploy → New deployment → Web app**. Choose **Execute as me** and **Anyone** only if you accept the public endpoint. The [web app](https://developers.google.com/apps-script/guides/web) runs as the owner. Requests must be signed for Drive operations, but someone with the URL can still consume script quota. Do not share script edit access. If your account does not allow this deployment type, continue using local files.
6. Paste the deployed URL ending in `/exec` into Beaver. Check that the pairing code is filled in. **Check and connect** reads the backup list without uploading documents. Save the URL alongside your pairing code.

## Check a round trip

Save a small test checklist, check an item and choose **Back up now**. The script creates a private folder named `beaver` on first upload. Choose **Refresh → Review**. The test checklist should count as already present. Try changing one checkbox after the upload, then review the same backup again. It should count as changed. Cancel to keep the current library exactly as it is.

## Move between devices

On another device, enter the same URL and pairing code directly. Choose **View backups → Review**. Expand a title to read the Markdown before importing. New documents retain their original IDs. Different text or progress for a known ID is offered as a separate copy. Uncheck **Keep both versions** to skip changed entries. Matching content and progress are skipped. Local documents are never replaced or deleted. Review and import again if the process is interrupted. Back up on the device you last edited before switching devices.

The list shows the newest 30 snapshots. Each upload adds a new file. Limits are 10,000 documents, 16 MiB of JSON before compression and 2 MiB of compressed payload. Drive storage and Apps Script quotas also apply. Google can see file sizes and creation times. If an upload times out, refresh before retrying.

**Disconnect this device** forgets the stored connection and leaves both local documents and Drive snapshots in place. Archive the deployment in Apps Script to turn the bridge off. Losing the pairing code can make your backups unrecoverable.
