# Public banner assets

2026-10-20 image retirement: [DEV0391](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0391-remove-unused-public-images.md) removes unused public pictures and moves their banner provenance into docs/design. Earlier image-generation and validation records below remain historical; retired binaries are available in published Git history.

2026-10-20 artifact retirement: the owner removed standalone design previews under [DEV0390](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/organisatory/DEV0390-remove-unneeded-design-previews.md). The record below preserves the original design/validation history; backticked preview paths identify retired artifacts. Runtime images/code are retained, with banner source/prompt provenance in public/images/retained-banner-provenance.json.

## Current background delivery

[DEV0392](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0392-optimize-public-background-image-delivery.md) step 1 imports the three original JPEGs as static image data. Next.js includes each file's content hash in its generated static media URL (`/_next/static/media/` locally, `/_next/static/immutable/media/` in the verified UAT build), and the optimizer uses that versioned source for its responsive URLs. Unchanged images can remain fresh in the browser's immutable cache; changing image bytes and rebuilding generates a new URL. Browser eviction, force reload and a changed optimizer variant can still require a request. UAT serves these optimized images with `Cache-Control: public,max-age=31536000,immutable` (one year); the local production optimizer returned `public, max-age=315360000, immutable` (ten years). Actual browser reuse and replacement checks are recorded in the ticket; neither duration guarantees the browser will retain a cached file.

Step 1 retained quality 95 to verify caching independently. Step 2 selects quality 85 after comparing actual optimized responses at 95, 85 and 75 in matching desktop, phone and high-density crops. The bounded optimizer allowlist is now 75/85/95, preserving other images' default quality and compatibility with older quality-95 requests. Step 3 uses `sizes="100vw"` for Home/Explore and keeps `(max-width: 480px) 480px, 100vw` explicitly for Events. Its double-height phone frame needs 480 CSS pixels of source width even when the visible viewport is narrower. Intermediate 960, 1440 and 2880 device widths reduce rounding up for phone and desktop pixel densities; all previous width variants remain available. Original JPEGs, format settings, eager/high-priority loading, banner dimensions and CSS crops are unchanged. Public background compression/caching does not change uploaded/profile-image normalization, authorization or caching, and no broad cache override is added.

## Activity sky covers

The three supplied photos retain their original framing in optimized WebP files. The app uses the corresponding photo for activity previews, publish confirmations and public detail pages, and as the fallback on Explore cards and map results. The interface centers **Lets move together** on the default photos.

- `default-event-sky.webp` is the 1200 × 908 pink-and-blue sky from `guillaume-galtier-3YrppYQPoCI-unsplash.jpg` by Guillaume Galtier. [MOV-442](https://linear.app/movx/issue/MOV-442)
- `default-appointment-sky.webp` is the 1200 × 802 orange sunset from `clint-patterson-tPRFj3A1rxo-unsplash.jpg` by Clint Patterson. [MOV-451](https://linear.app/movx/issue/MOV-451)
- `default-class-sky.webp` is the 800 × 1200 crescent-moon sky from `diego-ph-xW42e724p00-unsplash.jpg` by Diego PH. [MOV-442](https://linear.app/movx/issue/MOV-442)

## Default gym cover

`default-gym-cover.webp` is an 800 × 1200 WebP of Andrew Kayani’s supplied black-and-white training room photo, `andrew-kayani-4G08MoVJlig-unsplash.jpg`. The cards and public gym header use it when the gym has no usable cover. The interface centers **MovX Gym** over the image. [MOV-442](https://linear.app/movx/issue/MOV-442)

## Earlier activity covers

- `default-listing-cover.webp` is the 768 × 1150 runner and mountains photograph previously used in class publication confirmations. [Josh Gordon / Unsplash](https://unsplash.com/photos/fzHmP6z8OQ4) · [MOV-487](https://linear.app/movx/issue/MOV-487)
- `default-activity-preview.webp` is the 1200 × 800 landscape running photograph previously used in class creation previews. [Andrea Leopardi / Unsplash](https://unsplash.com/photos/QVD3Xht9txA) · [MOV-488](https://linear.app/movx/issue/MOV-488)
- `default-event-cover.webp` is the 1200 × 802 running-track photo from `land-o-lakes-inc-lAB4lRUKc0Q-unsplash.jpg` by Land O’Lakes, Inc. [MOV-488](https://linear.app/movx/issue/MOV-488)
- `default-appointment-cover.webp` is the 1200 × 800 black-and-white boxing photo from `michael-starkie--ktNaNqbomw-unsplash.jpg` by Michael Starkie. [MOV-492](https://linear.app/movx/issue/MOV-492)

## Sign in and Complete profile photograph

`sign-in-mountain.webp` is a 1600 × 1067 WebP of the supplied photograph of a man on a rocky hill. Sign in and Complete profile share it as a decorative background with separate crops on phones and desktops. [Mario Verduzco / Unsplash](https://unsplash.com/photos/AZ4FQv5lVxw) · [MOV-489](https://linear.app/movx/issue/MOV-489) · [MOV-491](https://linear.app/movx/issue/MOV-491)

## Former Events tug-of-war photograph

`events-tug-of-war.jpg` is the user-supplied photograph, copied unchanged from `amari-shutters-S1Xo-Ygp_q0-unsplash.jpg` under [DEV0353](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0353-add-face-free-events-banner.md). The local original is 7680 × 5120, 7,166,194 bytes, visually matching the supplied attachment at a higher resolution. SHA-256: `aba1e97d807452f71bd6cd8ec999790bd992df5d404e4c8230bdbb8d2ffb3728`. The filename credits Amari Shutters / Unsplash. It illustrates group activity and does not identify a MovX session, coach or confirmed venue.

[MOV-391](https://linear.app/movx/issue/MOV-391) retires the photograph from the Events directory. The former hero displayed the lower half of the source in a double-height, bottom-aligned frame. Every face in this photograph is above the source midpoint. DEV0392 delivered the historical responsive variants at quality 85.

## Explore training photograph

`explore-training.jpg` is the user-supplied black-and-white 5240 × 3493 training photograph, copied unchanged from `grace-anne-bobadilla-nH3Nkhu-C1Y-unsplash.jpg` under [DEV0351](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0351-align-explore-banner-and-search-with-home.md). File size: 2,928,622 bytes. SHA-256: `ffd2d73e4156b6a7a56b89fde482d5a9279a8b35815100ac61454ff6b90ceddc`. The source filename credits Grace Anne Bobadilla / Unsplash; no generated or edited image bytes are introduced. The photograph is illustrative and does not identify a MovX coach or training venue. The shared hero uses optimized responsive sources at quality 85 under DEV0392, cover cropping and the same responsive dimensions as Home. Explore uses a higher crop to retain the athletes' faces and a white left fade for readable HTML text.

## Animated Home collage

[MOV-378](https://linear.app/movx/issue/MOV-378) ships the original generated artwork approved in the standalone Home design. The four optimized WebP sheets in `home/` contain fictional martial arts athletes and a folded gi, combat training gear, foliage and a medicine ball, and two reel-style training stills. They contain no actual social media captures or identified MovX members or venues. The Home CSS uses each image as a decorative layer and the page serves it from the same origin.

## Earlier battle-rope photograph

`home-battle-ropes.jpg` is the user-selected 4161 × 2779 photograph, copied byte-for-byte from their local `karsten-winegeart-eGSBVVtVCCw-unsplash.jpg` source. It visually matches the attachment approved on 18 October 2026 under [DEV0350](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0350-soften-public-page-colors-and-replace-home-banner.md). SHA-256: `31913577cd4c7a24c3b7d0ba79c77c11f23c75cc785e9a4c984c11e2d5c96b58`.

Source attribution: [Karsten Winegeart / Unsplash photo eGSBVVtVCCw](https://unsplash.com/photos/eGSBVVtVCCw); [Unsplash license](https://unsplash.com/license). The photo is illustrative and does not identify a MovX coach or confirmed training venue. The original bytes are unedited. Next.js supplies optimized responsive delivery at quality 85 under DEV0392 with the responsive hints described above. CSS crops the image into the unchanged panoramic banner height, with a left fade for readable selectable slogan text; no generated content or stretching is introduced. Previous banner provenance is recorded below as history; unused binaries were retired under DEV0391.

## Earlier curved training collage — retired

`home-training-collage.png` was the approved B3 banner, copied byte-for-byte from the 2170 × 725 preview artwork (retired artifact: `previews/home-banner-collages/assets/banner-b3-ropes-kick.png`). The user selected it for actual Home under [DEV0308](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0308-adopt-curved-training-collage-home-banner.md). Battle ropes fill the middle; the kicking image replaces the high-knees group, while the other curved photo windows remain.

This AI-assisted composite was made with built-in imagegen under [DEV0307](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0307-preview-curved-banner-with-ropes-and-kick.md). The exact edit prompt (retired artifact: `previews/home-banner-collages/prompts/b3-ropes-kick.txt`) and input/output hashes and roles (retired artifact: `previews/home-banner-collages/provenance-b3-ropes-kick.json`) preserve its source trail. Separate source photographs do not depict a single MovX event, coach or venue. Next.js `getImageProps` supplies optimized responsive images. The dark-green slogan remains selectable HTML positioned over the photograph's bright opening, with a pale fallback when the image is unavailable.

[DEV0309](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0309-lower-home-banner-slogan-and-expand-framing.md) refines the actual page's CSS framing: a modestly taller desktop/tablet banner and lower slogan clear the kicking window and reveal more of the lower-right coaching scene. The artwork bytes stay unchanged; retained preview comparisons show earlier layout choices.

[DEV0310](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0310-improve-home-banner-image-quality.md) raises only this banner's responsive delivery quality from 75 to 95. The bounded Next.js allowlist retains 75 for other images. A minimum 480 CSS-pixel `sizes` hint accounts for the 160 px-tall phone crop, preventing an undersized request at high pixel densities. This preserves more of the PNG's existing detail without changing its bytes or claiming detail beyond its 2170 × 725 native resolution; downloaded images are larger than the former quality-75 variants.

## Earlier rooftop banner — retired

`home-coaching-banner.png` is the 2172 × 724 pixel approved banner, copied byte-for-byte from the rooftop preview asset (retired artifact: `previews/home-banner/assets/rooftop-coach-athlete-banner-v8.png`). It is an original fictional coaching scene, created with built-in imagegen under [DEV0301](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0301-preview-coached-boxing-banner.md); the scene prompt (retired artifact: `previews/home-banner/image-prompt-rooftop-v7.txt`) and framing prompt (retired artifact: `previews/home-banner/image-edit-prompt-rooftop-v8.txt`) preserve provenance. No stock-reference photograph is shipped.

The user initially selected this image and “Find your coach. Achieve your goals.” for actual Home under [DEV0303](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0303-adopt-compact-photographic-home.md). It illustrates coaching and is not a directory coach portrait or documented real training venue. DEV0308 replaces its Home use with B3; this original asset was subsequently retired under DEV0391 and remains available in published Git history.

Retained source manifests and generation/edit prompts for the two earlier production banners are available in [retained banner provenance](../../docs/design/retired-banner-provenance.json). The removed preview inventory and original file hashes are recorded in [the retirement manifest](../../docs/retired-design-previews.json).
