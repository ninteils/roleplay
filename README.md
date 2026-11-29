# Roleplay

**Grok chat and pictures to go with it, in one window**

Roleplay is a free Windows app. It puts Grok chat and the Perchance image generator in one window: you write a story with Grok as usual, and pictures for the scene appear right below Grok's reply.

**[Download the latest version](https://github.com/ninteils/roleplay/releases/latest)**

## How it works

Below Grok's latest reply there is a "Picture" button. When you click it, the app itself asks Grok for a prompt for that scene, passes the prompt to Perchance and shows the finished options below that reply.

In Auto mode, you don't need to click anything: a picture is drawn after every Grok reply. The chat doesn't scroll meanwhile, so you can finish reading the reply in peace. If the pictures appear below the spot you're reading, a "↓ Pictures ready" label shows up at the bottom. Click it, and the chat jumps to the pictures.

You can keep only the best options. Mark the ones you like and click "Pin selected": they stay under the message, and the rest disappear. If none of them fit, click "Again", and Perchance draws new options from the same prompt. And if the prompt itself is the problem, you can edit it by hand and draw the picture again.

Click a picture, and it opens full screen. You can flip through the pictures next to it with the arrows.

All pinned pictures of the chat are collected in the gallery on the side panel. When you click a scene in the gallery, the chat jumps to it.

If you regenerate a Grok reply, the pictures for the old version aren't lost: they come back when you switch back to the previous version of the reply.

## Settings

You can choose the style, shape and number of pictures in the app, just like on the Perchance website.

You can write down guidelines and restrictions for Grok, and the app will pass them to Grok with every prompt request. For Perchance, there is a negative prompt: it lists what should not appear in the picture.

The app can also automatically strip phrases that spoil the picture from the prompt. Grok likes to add something like "perfect hands" or "no artifacts", but words like these do the opposite: they draw the generator's attention to hands and artifacts. If you'd rather not figure all this out, click "Fill in recommended", and the fields will be filled with tested values.

The interface is translated into 14 languages. The app switches to your Windows language automatically, and you can change it with a button on the top bar.

The design is restrained and calm: gray tones, thin icons and nothing extra, so your attention stays on the story.

## Where your data is stored

Your Grok sign-in, pictures and settings are stored only on your computer, in the `data` folder next to the app. The app sends nothing to me and connects only to grok.com and perchance.org, like a regular browser. The pictures are kept in that folder as ordinary .jpg and .png files, so they are easy to find and copy. Don't send the `data` folder itself to anyone: it holds the sign-in to your Grok account.

## How to install and update

Unpack the archive to any folder and run `Roleplay.exe`: there is nothing to install. Then sign in to your Grok account right in the app window.

To update the app, unpack the new version over the old one. Your sign-in, pictures and settings will be kept.

On first launch, Windows may show a "Windows protected your PC" window. This happens with every app that doesn't have a paid digital signature. Click "More info", then "Run anyway".

## What you need

You need a computer with Windows 10 or 11 (64-bit), your own Grok account and an internet connection. A free Grok account is enough.

## Important notes

This is an unofficial app: it is not affiliated with xAI or Perchance, and they have not endorsed it.

To get a prompt, the app itself posts a message in your Grok chat asking Grok to write a prompt for the scene. That's why in Auto mode every turn of the story uses two Grok messages: one for the reply and one for the prompt.

The pictures are visible only in the app. They won't appear on the Grok website, because they are stored on your computer.

Use the app at your own risk and follow the terms of Grok and Perchance.

## Building from source

You need Node.js and Windows PowerShell.

```
npm install
npm start        # run the app
npm run build    # build dist\Roleplay and dist\Roleplay-<version>-windows.zip
```

If `node_modules\electron\dist` is missing after `npm install`, run `node node_modules/electron/install.js`.

## Support

The app is free and has no limits. If you like it, you can support me with a donation. It's entirely optional: the app will stay free either way.

- Boosty: https://boosty.to/alatreon/donate
- DonationAlerts: https://www.donationalerts.com/r/ninteils

## License

MIT, see [LICENSE](LICENSE). The release archive also includes the Electron and Chromium licenses.
