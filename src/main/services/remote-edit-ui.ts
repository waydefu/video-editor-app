/**
 * The 剪輯 page and the output start of the phone remote. It only talks to `/api/run` (commands from
 * `src/shared/command-catalog.ts`) and `/media/…`; pairing, connection and progress are in `remote-control-ui.ts`.
 */

export const REMOTE_EDIT_HTML = `
    <section id="editView" aria-label="剪輯">
      <div class="stage">
        <video id="video" playsinline controls preload="metadata" hidden></video>
        <img id="photo" alt="" hidden>
        <p id="stageNote" class="note" role="status">等待連線</p>
      </div>
      <div class="edit-head">
        <strong id="filmTitle">影片</strong>
        <span class="history">
          <button data-edit="undo" disabled>復原</button>
          <button data-edit="redo" disabled>重做</button>
        </span>
      </div>
      <p class="note">按住圖片再左右拖，就能換順序。</p>
      <ol class="strip" id="strip"></ol>
      <p class="note" id="editNote" role="status"></p>
      <div class="edit-head">
        <strong id="clipName"></strong>
        <span id="clipTime"></span>
      </div>
      <div id="videoTools" hidden>
        <div class="trim" id="trim">
          <span class="trim-kept" id="kept"></span>
          <span class="trim-now" id="now"></span>
          <input type="range" id="inHandle" aria-label="開頭" min="0" step="100">
          <input type="range" id="outHandle" aria-label="結尾" min="0" step="100">
        </div>
        <div class="tools">
          <button data-edit="in">從這裡開始</button>
          <button data-edit="split">在這裡分割</button>
          <button data-edit="out">到這裡結束</button>
        </div>
        <label class="slider" id="volumeRow">音量 <input type="range" id="volume" min="0" max="300" step="5"> <output id="volumeValue"></output></label>
      </div>
      <div class="tools" id="photoTools" hidden></div>
      <div class="tools" id="clipTools" hidden>
        <button data-edit="earlier">往前</button>
        <button data-edit="later">往後</button>
        <button data-edit="again">再用一次</button>
        <button data-edit="remove" class="cancel">移除</button>
      </div>
      <div id="pending" hidden>
        <strong>還沒放進影片</strong>
        <ul class="pending" id="pendingList"></ul>
      </div>
      <div id="music" hidden>
        <strong>配樂</strong>
        <ul class="pending" id="musicList"></ul>
      </div>
    </section>`;

export const REMOTE_EDIT_CSS = `
.tabs { display: flex; gap: 8px; margin-block: 12px; }
.tabs button { flex: 1; min-height: 48px; }
.tabs button[aria-current] { color: #081016; border-color: #c6f36b; background: #c6f36b; }
.stage { position: relative; display: grid; place-items: center; min-height: 180px; border-radius: 12px; overflow: hidden; background: #000; }
.stage video, .stage img { display: block; width: 100%; max-height: 46vh; object-fit: contain; }
.stage .note { position: absolute; margin: 0; padding: 4px 10px; border-radius: 8px; background: #081016cc; pointer-events: none; }
.stage .note:empty { display: none; }
.error { max-height: 9rem; overflow-y: auto; }
.edit-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; }
.edit-head strong { min-width: 0; overflow-wrap: anywhere; }
.edit-head span { flex: none; color: #a9bfd0; font-variant-numeric: tabular-nums; }
.history { display: flex; gap: 8px; }
.history button { min-height: 44px; font-size: 0.9375rem; }
.tools { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.tools button { flex: 1 1 4.5rem; min-height: 48px; padding-inline: 6px; }
.tools button[aria-pressed="true"] { border-color: #c6f36b; color: #c6f36b; }
.trim { position: relative; height: 44px; margin-top: 8px; }
.trim::before { content: ""; position: absolute; inset: 18px 14px; border-radius: 4px; background: #293944; }
.trim-kept, .trim-now { position: absolute; pointer-events: none; }
.trim-kept { top: 18px; height: 8px; background: #c6f36b; }
.trim-now { top: 12px; width: 2px; height: 20px; background: #fff; }
.trim input { position: absolute; inset: 0; width: 100%; height: 44px; margin: 0; background: none; pointer-events: none; appearance: none; -webkit-appearance: none; }
.trim input::-webkit-slider-runnable-track { background: none; }
.trim input::-webkit-slider-thumb { width: 28px; height: 40px; border: 2px solid #081016; border-radius: 8px; background: #c6f36b; pointer-events: auto; appearance: none; -webkit-appearance: none; }
.trim input::-moz-range-track { background: none; }
.trim input::-moz-range-thumb { width: 24px; height: 36px; border: 2px solid #081016; border-radius: 8px; background: #c6f36b; pointer-events: auto; }
.slider { display: flex; align-items: center; gap: 10px; min-height: 48px; margin-top: 6px; }
.slider input { flex: 1; min-width: 0; height: 44px; accent-color: #c6f36b; }
.slider output { min-width: 3.2em; text-align: right; font-variant-numeric: tabular-nums; }
.strip { display: flex; gap: 8px; margin: 8px 0 0; padding: 4px 2px 12px; overflow-x: auto; list-style: none; }
.strip li { position: relative; flex: none; width: 112px; border: 2px solid transparent; border-radius: 10px; overflow: hidden; background: #101a22; -webkit-touch-callout: none; user-select: none; -webkit-user-select: none; }
.strip li.is-selected { border-color: #c6f36b; }
.strip li.is-dragging { opacity: .75; transform: scale(1.05); border-color: #fff; }
.strip img { display: block; width: 100%; height: 64px; object-fit: cover; background: #000; pointer-events: none; }
.strip button { display: block; width: 100%; min-height: 0; padding: 0; border: 0; border-radius: 0; background: none; font-weight: 400; }
.strip small { display: flex; justify-content: space-between; gap: 6px; padding: 4px 6px; font-size: 0.8125rem; }
.strip b { color: #c6f36b; }
.pending { margin: 6px 0 0; padding: 0; list-style: none; }
.pending li { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; padding-block: 6px; }
.pending li > span { flex: 1 1 8rem; min-width: 0; overflow-wrap: anywhere; }
.pending button { min-height: 44px; }
#music, #pending { margin-top: 14px; }
select { width: 100%; min-height: 48px; padding: 8px 12px; border: 1px solid #567083; border-radius: 10px; color: #fff; background: #233341; font: inherit; }
#checkWarnings { margin-top: 8px; color: #ffd98a; white-space: pre-line; }`;

export const REMOTE_EDIT_JS = String.raw`(() => {
  const remote = window.sceneryRemote;
  const get = (id) => document.getElementById(id);
  const video = get("video");
  const photo = get("photo");
  const strip = get("strip");
  const inHandle = get("inHandle");
  const outHandle = get("outHandle");
  const say = (text) => { get("editNote").textContent = text; };
  let project;
  let selectedId;
  let busy = false;
  let playNext = false;
  let shownClip;
  let loads = 0;

  const time = (ms) => {
    const tenths = Math.max(0, Math.round((ms || 0) / 100));
    return Math.floor(tenths / 600) + ":" + String(Math.floor(tenths % 600 / 10)).padStart(2, "0") + "." + tenths % 10;
  };
  const clipOf = (id) => project?.clips.find((clip) => clip.clipId === id);
  const selected = () => clipOf(selectedId);
  const isVideo = (clip) => clip?.kind === "VIDEO" && clip.outMs > 0;
  const keptMs = (clip) => clip.kind === "IMAGE"
    ? clip.durationMs || 5000
    : (clip.cutRanges || []).reduce((sum, cut) =>
        sum - Math.max(0, Math.min(cut.endMs, clip.outMs) - Math.max(cut.startMs, clip.inMs)), clip.outMs - clip.inMs);

  const run = async (command, args = {}) =>
    (await remote.api("/api/run", { method: "POST", body: JSON.stringify({ command, args }) })).result;

  async function load() {
    const request = ++loads;
    const next = await run("project_get");
    if (request === loads) show(next);
  }

  /** One change at a time, always based on what is on screen: the computer refuses it when that is out of date. */
  async function edit(command, args) {
    if (busy || !project) return;
    busy = true;
    say("正在套用…");
    update();
    try {
      const result = await run(command, { ...args, expectedVersion: project.version });
      loads += 1;
      if (result.addedClipId) selectedId = result.addedClipId;
      show(result.project || result);
      say("");
    } catch (error) {
      say(error.message);
      await load().catch(() => undefined);
    } finally {
      busy = false;
      update();
    }
  }

  // ---- pictures ----
  /** The computer may still be making the picture: ask again until it is there or something else is shown. */
  async function whenReady(url, wanted) {
    while (wanted()) {
      const response = await fetch(url, { method: "HEAD" }).catch(() => undefined);
      if (response?.status === 200) return wanted();
      if (response && response.status >= 400) return false;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    return false;
  }
  const thumbnails = new Map();
  function thumbnail(clipId) {
    let image = thumbnails.get(clipId);
    if (!image) {
      image = document.createElement("img");
      image.alt = "";
      image.loading = "lazy";
      image.draggable = false;
      const url = "/media/" + clipId + "/thumbnail";
      image.onerror = () => setTimeout(() => { if (image.isConnected) image.src = url + "?again=" + Date.now(); }, 4000);
      image.src = url;
      thumbnails.set(clipId, image);
    }
    return image;
  }
  async function showStage(clip) {
    if (shownClip === clip?.clipId) return;
    shownClip = clip?.clipId;
    const id = shownClip;
    video.pause();
    video.hidden = true;
    photo.hidden = true;
    video.removeAttribute("src");
    video.load();
    const note = get("stageNote");
    note.textContent = clip ? "正在準備預覽…" : "影片還是空的，請先在電腦上加入素材。";
    if (!clip) return;
    const film = clip.kind === "VIDEO";
    const url = "/media/" + id + (film ? "/video" : "/photo");
    if (!(await whenReady(url, () => shownClip === id))) {
      if (shownClip === id) note.textContent = "這個素材目前沒有預覽。";
      return;
    }
    note.textContent = "";
    if (!film) {
      photo.src = url;
      photo.hidden = false;
      if (playNext) setTimeout(() => { if (shownClip === id && playNext) next(); }, keptMs(clip));
      return;
    }
    video.src = url;
    video.hidden = false;
    video.currentTime = (selected()?.inMs || 0) / 1000;
    if (playNext) video.play().catch(() => { playNext = false; });
  }
  /** Plays the film clip by clip, leaving out what was cut. Crossfades and music are only in the output. */
  function next() {
    const index = project.clips.findIndex((clip) => clip.clipId === selectedId);
    const following = project.clips[index + 1];
    if (following) select(following.clipId);
    else playNext = false;
  }
  video.addEventListener("play", () => {
    playNext = true;
    const clip = selected();
    const at = video.currentTime * 1000;
    if (clip && (at < clip.inMs - 50 || at >= clip.outMs - 50)) video.currentTime = clip.inMs / 1000;
  });
  video.addEventListener("pause", () => { if (!video.ended && !video.hidden && !advancing) playNext = false; });
  let advancing = false;
  video.addEventListener("ended", () => next());
  video.addEventListener("timeupdate", () => {
    const clip = selected();
    if (!isVideo(clip) || shownClip !== clip.clipId) return;
    const at = video.currentTime * 1000;
    placeNow(clip, at);
    if (video.paused) return;
    const cut = clip.cutRanges.find((range) => at >= range.startMs && at < range.endMs - 50);
    if (cut) video.currentTime = Math.min(cut.endMs, clip.outMs) / 1000;
    else if (at >= clip.outMs) {
      advancing = true;
      video.pause();
      next();
      setTimeout(() => { advancing = false; }, 0);
    }
  });

  // ---- drawing ----
  // The handles are 28px wide and stop at the ends of the rail, so positions are measured between their centres.
  const along = (ratio) => "calc(14px + (100% - 28px) * " + Math.max(0, Math.min(1, ratio)) + ")";
  function placeNow(clip, at) { get("now").style.left = along(at / clip.sourceDurationMs); }
  function placeRange(clip, inMs, outMs) {
    const kept = get("kept").style;
    kept.left = along(inMs / clip.sourceDurationMs);
    kept.width = "calc((100% - 28px) * " + Math.max(0, outMs - inMs) / clip.sourceDurationMs + ")";
    get("clipTime").textContent = time(inMs) + " – " + time(outMs);
  }
  function show(nextProject) {
    project = nextProject;
    if (!selected()) selectedId = project.clips[0]?.clipId;
    draw();
  }
  function select(clipId) {
    selectedId = clipId;
    draw();
    const item = [...strip.children].find((child) => child.dataset.id === clipId);
    item?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }
  function element(tag, text) {
    const made = document.createElement(tag);
    if (text !== undefined) made.textContent = text;
    return made;
  }
  function draw() {
    const clip = selected();
    get("filmTitle").textContent = "影片 " + project.clips.length + " 段 · " + time(project.outputDurationMs);
    if (!dragging) strip.replaceChildren(...project.clips.map((item, index) => {
      const row = element("li");
      row.dataset.id = item.clipId;
      row.classList.toggle("is-selected", item.clipId === selectedId);
      const button = element("button");
      button.type = "button";
      button.setAttribute("aria-label", "第 " + (index + 1) + " 段 " + item.fileName);
      const caption = element("small");
      caption.append(element("b", index + 1), element("span", item.kind ? time(keptMs(item)) : "—"));
      button.append(thumbnail(item.clipId), caption);
      row.append(button);
      return row;
    }));
    for (const id of thumbnails.keys()) if (!clipOf(id)) thumbnails.delete(id);

    get("clipName").textContent = clip?.fileName || "";
    get("clipTime").textContent = "";
    get("videoTools").hidden = !isVideo(clip);
    if (isVideo(clip)) {
      for (const handle of [inHandle, outHandle]) handle.max = clip.sourceDurationMs;
      inHandle.value = clip.inMs;
      outHandle.value = clip.outMs;
      placeRange(clip, clip.inMs, clip.outMs);
      if (shownClip !== clip.clipId) placeNow(clip, clip.inMs);
      const parts = clip.volumeSegments;
      // Different volumes inside one clip are set on the computer; one slider would throw them away.
      get("volumeRow").hidden = parts.length > 1;
      const volume = parts[0]?.volumePercent ?? 100;
      get("volume").value = volume;
      get("volumeValue").textContent = volume + "%";
    }
    const photoTools = get("photoTools");
    photoTools.hidden = clip?.kind !== "IMAGE";
    if (clip?.kind === "IMAGE") {
      get("clipTime").textContent = time(clip.durationMs);
      photoTools.replaceChildren(...[3, 4, 5, 6, 7].map((seconds) => {
        const button = element("button", seconds + " 秒");
        button.setAttribute("aria-pressed", String(clip.durationMs === seconds * 1000));
        button.onclick = () => edit("photo_set_duration", { clipId: clip.clipId, durationMs: seconds * 1000 });
        return button;
      }));
    }
    get("clipTools").hidden = !clip;
    get("pending").hidden = !project.pendingClips.length;
    get("pendingList").replaceChildren(...project.pendingClips.map((item) => {
      const row = element("li");
      const add = element("button", "加到最後");
      add.onclick = () => edit("clip_place", { clipId: item.clipId, position: "END" });
      row.append(element("span", item.fileName), add);
      return row;
    }));
    get("music").hidden = !project.music.length;
    get("musicList").replaceChildren(...project.music.map((track) => {
      const row = element("li");
      const label = element("label");
      label.className = "slider";
      const input = element("input");
      const value = element("output", track.volumePercent + "%");
      Object.assign(input, { type: "range", min: 0, max: 200, step: 5, value: track.volumePercent });
      input.setAttribute("aria-label", track.fileName + " 音量");
      input.oninput = () => { value.textContent = input.value + "%"; };
      input.onchange = () => edit("music_set", { trackId: track.trackId, volumePercent: Number(input.value) });
      label.append(input, value);
      row.append(element("span", track.fileName), label);
      return row;
    }));
    void showStage(clip);
    update();
  }
  function update() {
    const index = project ? project.clips.findIndex((clip) => clip.clipId === selectedId) : -1;
    const off = busy || !project;
    for (const control of get("editView").querySelectorAll("button, input")) control.disabled = off;
    const button = (name) => get("editView").querySelector('[data-edit="' + name + '"]');
    button("earlier").disabled = off || index <= 0;
    button("later").disabled = off || index < 0 || index >= project.clips.length - 1;
    button("undo").disabled = off || !project.canUndo;
    button("redo").disabled = off || !project.canRedo;
  }

  // ---- editing ----
  const here = () => Math.round(video.currentTime * 1000);
  const actions = {
    in: (clip) => here() < clip.outMs - 100
      ? edit("clip_trim", { clipId: clip.clipId, inMs: here(), outMs: clip.outMs })
      : say("開頭要在結尾之前。"),
    out: (clip) => here() > clip.inMs + 100
      ? edit("clip_trim", { clipId: clip.clipId, inMs: clip.inMs, outMs: Math.min(here(), clip.sourceDurationMs) })
      : say("結尾要在開頭之後。"),
    split: (clip) => edit("clip_split", { clipId: clip.clipId, atMs: here() }),
    earlier: (clip) => move(clip.clipId, project.clips.indexOf(clip) - 1),
    later: (clip) => move(clip.clipId, project.clips.indexOf(clip) + 1),
    again: (clip) => edit("clip_duplicate", { clipId: clip.clipId }),
    remove: (clip) => {
      const index = project.clips.indexOf(clip);
      const neighbour = project.clips[index + 1] || project.clips[index - 1];
      return edit("clip_remove", { clipId: clip.clipId }).then(() => {
        if (clipOf(clip.clipId)) return;
        if (neighbour && clipOf(neighbour.clipId)) select(neighbour.clipId);
        say("已從影片移除；原始檔還在，按「復原」可放回。");
      });
    },
    undo: () => edit("undo", {}),
    redo: () => edit("redo", {}),
  };
  const move = (clipId, toIndex) => edit("clip_move", { clipId, toIndex });
  for (const button of document.querySelectorAll("[data-edit]")) {
    button.onclick = () => {
      const clip = selected();
      if (clip || button.dataset.edit === "undo" || button.dataset.edit === "redo") void actions[button.dataset.edit](clip);
    };
  }
  const range = (moved) => {
    const inMs = Number(inHandle.value);
    const outMs = Number(outHandle.value);
    if (outMs - inMs >= 200) return { inMs, outMs };
    return moved === inHandle ? { inMs: Math.max(0, outMs - 200), outMs } : { inMs, outMs: inMs + 200 };
  };
  for (const handle of [inHandle, outHandle]) {
    handle.oninput = () => {
      const { inMs, outMs } = range(handle);
      inHandle.value = inMs;
      outHandle.value = outMs;
      placeRange(selected(), inMs, outMs);
      // The picture follows the handle, so the cut is chosen by eye.
      video.pause();
      video.currentTime = (handle === inHandle ? inMs : outMs) / 1000;
    };
    handle.onchange = () => {
      const { inMs, outMs } = range(handle);
      void edit("clip_trim", { clipId: selectedId, inMs, outMs: Math.min(outMs, selected().sourceDurationMs) });
    };
  }
  get("volume").oninput = () => { get("volumeValue").textContent = get("volume").value + "%"; };
  get("volume").onchange = () => {
    const clip = selected();
    const volumePercent = Number(get("volume").value);
    const segments = volumePercent === 100 ? [] : [{ startMs: clip.inMs, endMs: clip.outMs, volumePercent }];
    void edit("clip_set_volume", { clipId: clip.clipId, segments });
  };

  // ---- dragging in the strip: hold, then move ----
  let dragging;
  let hold;
  let pressed;
  let dropped = false;
  strip.addEventListener("pointerdown", (event) => {
    const item = event.target.closest("li");
    dropped = false;
    if (!item || busy || event.button > 0) return;
    pressed = { item, x: event.clientX };
    clearTimeout(hold);
    hold = setTimeout(() => {
      dragging = item;
      item.classList.add("is-dragging");
      navigator.vibrate?.(15);
    }, 300);
  });
  // Without this the browser would scroll the strip and end the drag.
  strip.addEventListener("touchmove", (event) => { if (dragging) event.preventDefault(); }, { passive: false });
  strip.addEventListener("contextmenu", (event) => event.preventDefault());
  window.addEventListener("pointermove", (event) => {
    if (!dragging) {
      if (pressed && Math.abs(event.clientX - pressed.x) > 8) clearTimeout(hold);
      return;
    }
    const box = strip.getBoundingClientRect();
    if (event.clientX < box.left + 40) strip.scrollBy(-14, 0);
    else if (event.clientX > box.right - 40) strip.scrollBy(14, 0);
    const after = [...strip.children].find((item) => {
      if (item === dragging) return false;
      const other = item.getBoundingClientRect();
      return event.clientX < other.left + other.width / 2;
    });
    strip.insertBefore(dragging, after || null);
  });
  const endDrag = (cancelled) => {
    clearTimeout(hold);
    pressed = undefined;
    if (!dragging) return;
    const item = dragging;
    dragging = undefined;
    dropped = true;
    item.classList.remove("is-dragging");
    const toIndex = [...strip.children].indexOf(item);
    if (cancelled || project.clips[toIndex]?.clipId === item.dataset.id) draw();
    else {
      selectedId = item.dataset.id;
      void move(item.dataset.id, toIndex);
    }
  };
  window.addEventListener("pointerup", () => endDrag(false));
  window.addEventListener("pointercancel", () => endDrag(true));
  strip.addEventListener("click", (event) => {
    const item = event.target.closest("li");
    if (!item || dropped) return;
    playNext = false;
    select(item.dataset.id);
  });

  // ---- output ----
  const startDialog = get("startDialog");
  let choices;
  get("openStart").onclick = async () => {
    const button = get("openStart");
    button.disabled = true;
    remote.message("actionStatus", "正在檢查空間與設定…");
    remote.showError("");
    choices = get("resolution").value ? { resolution: get("resolution").value } : {};
    try {
      const check = await run("render_check", choices);
      remote.message("actionStatus", "");
      if (!check.canRender) return remote.showError(check.reason);
      get("checkSummary").textContent = "長度 " + time(check.durationMs) + "，" + check.resolution +
        "，大約 " + (check.estimatedBytes / 1073741824).toFixed(2) + " GB（可用 " + (check.freeBytes / 1073741824).toFixed(0) + " GB）。" +
        (check.burnsSubtitles ? "會把字幕印在畫面上。" : "");
      get("checkWarnings").textContent = check.warnings.map((text) => "• " + text).join("\n");
      startDialog.showModal();
    } catch (error) {
      remote.message("actionStatus", "");
      remote.showError(error.message);
    } finally {
      button.disabled = false;
    }
  };
  get("keepWaiting").onclick = () => startDialog.close();
  get("confirmStart").onclick = async () => {
    startDialog.close();
    remote.message("actionStatus", "正在開始輸出…");
    try {
      await run("render_start", { ...choices, acceptWarnings: true });
      remote.message("actionStatus", "");
    } catch (error) {
      remote.message("actionStatus", "");
      remote.showError(error.message);
    }
  };

  const openTab = (name) => {
    for (const tab of document.querySelectorAll("[data-tab]")) {
      if (tab.dataset.tab === name) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
      get(tab.dataset.tab).hidden = tab.dataset.tab !== name;
    }
    if (name !== "editView") video.pause();
  };
  for (const tab of document.querySelectorAll("[data-tab]")) tab.onclick = () => openTab(tab.dataset.tab);

  update();
  remote.onReady = () => load().catch((error) => say(error.message));
  remote.onProjectChanged = (updatedAt) => {
    // Our own change is already on screen.
    if (!busy && !dragging && updatedAt !== project?.updatedAt) load().catch(() => undefined);
  };
  if (remote.ready) remote.onReady();
})();`;
