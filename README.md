# sprite-to-ply2d

A [Claude Code](https://claude.com/claude-code) skill that turns flat 2D pixel art sprites into posable 3D voxel models ("sprite stacking") and renders them from 16 directions with two cameras. It uses [ply2d](https://github.com/danielwh2/ply2d) by Daniel White.

**See it in action:** [The Blue Island](https://santiherranz.itch.io/tiny-swords-island), a small diorama you can spin in your browser. Its characters were converted with this skill from [Tiny Swords](https://pixelfrog-assets.itch.io/tiny-swords) by Pixel Frog.

![The template character from 16 directions: side camera above, high camera below](docs/template-16-directions.png)

*The placeholder character that ships with the template, in 16 directions and with both cameras.*

## How it works

A sprite only shows one side of a character. Claude measures it and works out the volume behind the drawing. The kit does the mechanical part and checks the result.

1. **Measure.** The kit reads the sprite sheet pixel by pixel: palette, outline, ground point, and the pose in every frame.
2. **Model.** Claude writes one file, `character.mjs`: a posable model where one pixel is one voxel.
3. **Compare.** Each frame is shown next to the original sprite, with the differences marked.
4. **Build.** You get the voxel models, 16-direction sheets, GIF previews and an offline viewer.
5. **Verify.** Twelve checks have to pass before a conversion counts as finished. They cover palette, frame timing, likeness to the sprite, clipping and visual review.

## Install

You need Node 20 or later, git, and an internet connection the first time, to download ply2d.

macOS, Linux or Git Bash:

```bash
git clone https://github.com/santiHerranz/sprite-to-ply2d ~/.claude/skills/sprite-to-ply2d
```

Windows PowerShell:

```powershell
git clone https://github.com/santiHerranz/sprite-to-ply2d "$HOME\.claude\skills\sprite-to-ply2d"
```

Then ask Claude Code for something like:

> Turn this character's sprite sheet into a 3D voxel model with ply2d, with its idle and run animations in 16 directions.

## Use the kit without Claude

The kit is plain Node, so you can also write the model yourself:

```bash
node scripts/setup.mjs ../my-character
cd ../my-character
node kit/build.mjs
```

This builds the placeholder character. Replace it in `character.mjs` with your own. Every tool in `kit/` explains itself with `--help`.

## Art and licenses

- The skill is released under the [MIT License](LICENSE).
- ply2d is a separate project, also MIT. The setup script downloads it from its own repository.
- No third-party art is included. The pawn in `references/pawn-example` is code only: it needs your own copy of the sprite.
- A model made from a sprite is still derived from that art. Check its license before you share the result.

## Credits

Made by Santi Herranz with Claude, Anthropic's AI, which wrote most of the code and the documentation.
