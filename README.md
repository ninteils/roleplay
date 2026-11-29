# Roleplay

**Your Grok chat and pictures for it, in one window**

Roleplay is a free Windows app that brings your Grok chat and the Perchance image generator together in one window. You write a story with Grok, and illustrations for each scene appear right below it. No switching tabs, copying prompts or saving pictures by hand, so nothing breaks the mood of the story.

**[Download the latest version](https://github.com/ninteils/roleplay/releases/latest)**

## Features

- **Auto mode** draws a picture after every Grok reply. The chat doesn't scroll, so you can keep reading. When the pictures are ready, a "↓ Pictures ready" label appears.
- **Pick the best.** Mark the pictures you like and pin them under the message; the rest disappear. If none of them work, click "Again".
- **Prompt editing.** Edit the prompt by hand and draw again.
- **Full-screen view.** Click a picture to open it full screen and browse with the arrow keys.
- **Gallery.** All pinned pictures of the chat are collected in one panel. Click a scene to jump to it in the chat.
- **Perchance settings:** style, shape and number of pictures, just like on the site.
- **Prompt control:**
  - guidelines and restrictions for Grok;
  - a negative prompt for Perchance;
  - automatic removal of phrases that spoil the result;
  - a button that fills in tested values.
- **Tied to reply versions.** If you regenerate a Grok reply, the old pictures come back when you switch to the previous version.
- **14 interface languages.** The language is set automatically from your Windows language.
- **A clean, understated interface** that doesn't distract from the story.

## Your data stays with you

Your Grok sign-in, pictures and settings are stored only on your computer, in the `data` folder next to the app. The app sends nothing to the author and connects only to grok.com and perchance.org, just like a regular browser. Pictures are saved as ordinary .jpg and .png files that are easy to find and copy.

## Installation and updates

- Unpack the archive to any folder and run `Roleplay.exe`. No installation needed.
- Sign in to your Grok account right in the app window.
- To update, unpack the new version over the old one. Your sign-in, pictures and settings are kept.
- If Windows shows "Windows protected your PC", click "More info", then "Run anyway". This happens with any app that doesn't have a paid code signature.

## Requirements

- Windows 10 or 11, 64-bit
- Your own Grok account (a free one works)
- An internet connection

## Important

- This is an unofficial app. It is not affiliated with or endorsed by xAI or Perchance.
- The app sends a prompt request to your chat on its own. In Auto mode, every turn uses two Grok messages.
- Pictures are visible only in the app; they won't appear on the Grok website.
- Use the app at your own risk and in accordance with the terms of these services.

## Building from source

You need Node.js and Windows PowerShell.

```
npm install
npm start        # run the app
npm run build    # build dist\Roleplay and dist\Roleplay-<version>-windows.zip
```

If `node_modules\electron\dist` is missing after `npm install`, run `node node_modules/electron/install.js`.

## Support

Roleplay is free and has no limits. If you like it, you can support the author with a donation. It's entirely optional.

- Boosty: https://boosty.to/alatreon/donate
- DonationAlerts: https://www.donationalerts.com/r/ninteils

## License

MIT, see [LICENSE](LICENSE). The release archive also includes the Electron and Chromium licenses.
