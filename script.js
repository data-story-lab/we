(() => {
  // My Little Journey — Supabase reflection editor
  // IMPORTANT: replace the placeholder below with your Supabase Publishable key.
  const SUPABASE_URL = "https://gmghzvsllklmnjtvwixv.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_v7XrHNr943DD81ki3rX9KA_4iYuRr6o";
  const OWNER_UID = "b21028dd-b5b9-448c-affa-dd099e46a769";
  // Store cat photos in an existing week slot and distinguish them by path.
  const CAT_GALLERY_WEEK = 6;
  const FIELD_INFO = [
    ["happened", "What happened this week?", "Describe the key events, classes, or experiences..."],
    ["learned", "What did I learn?", "What ideas, skills, or insights did I gain?"],
    ["challenges", "Challenges and questions", "What was difficult? What questions remain?"],
    ["next_steps", "Additional reflection", "What will I do next week?"]
  ];

  const pages = [...document.querySelectorAll("[data-page]")];
  const navLinks = [...document.querySelectorAll("[data-page-link]")];
  const editors = new Map();
  const saveTimers = new Map();
  const savedValues = new Map();
  let client = null;
  let currentUser = null;

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function showPage() {
    const wanted = location.hash.slice(1) || "home";
    const pageName = pages.some(p => p.dataset.page === wanted) ? wanted : "home";
    pages.forEach(p => p.classList.toggle("active", p.dataset.page === pageName));
    const activeNav = pageName.startsWith("week") ? "reflections" : pageName;
    navLinks.forEach(a => a.classList.toggle("active", a.dataset.pageLink === activeNav));
    window.scrollTo(0, 0);
  }

  function makeImageLightbox() {
    if (document.getElementById("image-lightbox")) return;
    const dialog = make("dialog", "image-lightbox");
    dialog.id = "image-lightbox";
    const close = make("button", "lightbox-close", "Close ×");
    close.type = "button";
    close.addEventListener("click", () => dialog.close());
    const image = make("img");
    const caption = make("p", "lightbox-caption");
    dialog.append(close, image, caption);
    dialog.addEventListener("click", event => {
      if (event.target === dialog) dialog.close();
    });
    dialog._image = image;
    dialog._caption = caption;
    document.body.append(dialog);
  }

  function renderCatPhotoControls() {
    const controls = document.getElementById("cat-photo-controls");
    const access = document.getElementById("cat-photo-access");
    if (!controls || !access) return;
    const owner = !!currentUser && currentUser.id === OWNER_UID;
    controls.hidden = !owner;
    access.hidden = owner;
  }

  function openLightbox(image, caption = "") {
    const lightbox = document.getElementById("image-lightbox");
    lightbox._image.src = image.src;
    lightbox._image.alt = image.alt;
    lightbox._caption.textContent = caption;
    lightbox.showModal();
  }

  async function loadCatGallery() {
    const gallery = document.getElementById("cat-gallery");
    const status = document.getElementById("cat-photo-status");
    if (!gallery || !status || !client) return;

    status.textContent = "Loading cat photos…";
    gallery.replaceChildren();
    const { data, error } = await client
      .from("reflection_images")
      .select("id, storage_path, caption, created_at")
      .eq("week_number", CAT_GALLERY_WEEK)
      .like("storage_path", "%/cats/%")
      .order("created_at", { ascending: true });

    if (error) {
      status.textContent = "Could not load cat photos: " + error.message;
      return;
    }
    if (!data || data.length === 0) {
      status.textContent = "Your cat photos will appear here after you upload them.";
      return;
    }

    status.textContent = "";
    data.forEach(item => {
      const card = make("figure", "cat-photo-card");
      const image = make("img");
      const { data: urlData } = client.storage
        .from("reflection-images")
        .getPublicUrl(item.storage_path);
      image.src = urlData.publicUrl;
      image.alt = "Cat photo";
      image.loading = "lazy";
      image.tabIndex = 0;
      image.setAttribute("role", "button");
      image.setAttribute("aria-label", "View larger cat photo");
      image.addEventListener("click", () => openLightbox(image));
      image.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openLightbox(image);
        }
      });
      card.append(image);

      if (currentUser && currentUser.id === OWNER_UID) {
        const remove = make("button", "cat-photo-delete", "Delete");
        remove.type = "button";
        remove.setAttribute("aria-label", "Delete cat photo");
        remove.addEventListener("click", async () => {
          if (!window.confirm("Delete this cat photo?")) return;
          remove.disabled = true;
          status.textContent = "Deleting photo…";
          const { error: storageError } = await client.storage
            .from("reflection-images")
            .remove([item.storage_path]);
          if (storageError) {
            status.textContent = "Delete failed: " + storageError.message;
            remove.disabled = false;
            return;
          }
          const { error: recordError } = await client
            .from("reflection_images")
            .delete()
            .eq("storage_path", item.storage_path);
          if (recordError) {
            status.textContent = "The photo file was removed, but its record could not be deleted: " + recordError.message;
            return;
          }
          await loadCatGallery();
        });
        card.append(remove);
      }

      gallery.append(card);
    });
  }

  async function uploadCatPhotos() {
    const filesInput = document.getElementById("cat-photo-files");
    const uploadButton = document.getElementById("cat-photo-upload");
    const status = document.getElementById("cat-photo-status");
    if (!client || !currentUser || currentUser.id !== OWNER_UID) return;
    const files = [...(filesInput?.files || [])];
    if (!files.length) {
      status.textContent = "Choose one or more cat photos first.";
      return;
    }

    uploadButton.disabled = true;
    for (let index = 0; index < files.length; index++) {
      const file = files[index];
      if (!file.type.startsWith("image/")) {
        status.textContent = "Please choose image files only.";
        uploadButton.disabled = false;
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        status.textContent = file.name + " is too large. Each photo must be 10 MB or less.";
        uploadButton.disabled = false;
        return;
      }

      status.textContent = "Uploading photo " + (index + 1) + " of " + files.length + "…";
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = OWNER_UID + "/cats/" + Date.now() + "-" + index + "-" + safeName;
      const { error: uploadError } = await client.storage
        .from("reflection-images")
        .upload(path, file, { upsert: false, contentType: file.type });
      if (uploadError) {
        status.textContent = "Upload failed: " + uploadError.message;
        uploadButton.disabled = false;
        return;
      }

      const { error: recordError } = await client
        .from("reflection_images")
        .insert({
          user_id: currentUser.id,
          week_number: CAT_GALLERY_WEEK,
          storage_path: path,
          caption: ""
        });
      if (recordError) {
        await client.storage.from("reflection-images").remove([path]);
        status.textContent = "Could not save photo details: " + recordError.message;
        uploadButton.disabled = false;
        return;
      }
    }

    filesInput.value = "";
    uploadButton.disabled = true;
    status.textContent = "Cat photos uploaded successfully.";
    await loadCatGallery();
  }

  function prepareCatGallery() {
    const filesInput = document.getElementById("cat-photo-files");
    const uploadButton = document.getElementById("cat-photo-upload");
    if (!filesInput || !uploadButton) return;
    filesInput.addEventListener("change", () => {
      uploadButton.disabled = !filesInput.files.length;
    });
    uploadButton.addEventListener("click", uploadCatPhotos);
    renderCatPhotoControls();
  }

  function setStatus(week, message, state = "") {
    const editor = editors.get(week);
    if (!editor) return;
    editor.status.textContent = message;
    editor.status.dataset.state = state;
  }

  function makeAccountPanel() {
    const host = document.querySelector('[data-page="reflections"]');
    if (!host || document.getElementById("account-panel")) return;

    const panel = make("section", "account-panel");
    panel.id = "account-panel";
    panel.append(make("h2", "", "Reflection editor"));
    const description = make("p", "account-description",
      "Saved reflections are public to read. Sign in with the owner account to edit.");
    const form = make("form", "account-form");
    const email = make("input");
    email.type = "email";
    email.autocomplete = "username";
    email.placeholder = "Your email";
    email.required = true;
    const password = make("input");
    password.type = "password";
    password.autocomplete = "current-password";
    password.placeholder = "Your password";
    password.required = true;
    const signIn = make("button", "reflection-button", "Sign in");
    signIn.type = "submit";
    form.append(email, password, signIn);
    const signOut = make("button", "reflection-button secondary", "Sign out");
    signOut.type = "button";
    signOut.hidden = true;
    const message = make("p", "account-message",
      "Use the email and password you created in Supabase Authentication → Users.");
    message.setAttribute("role", "status");
    panel.append(description, form, signOut, message);
    host.insertBefore(panel, host.querySelector(".week-list"));

    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!client) return;
      signIn.disabled = true;
      message.textContent = "Signing in…";
      const { error } = await client.auth.signInWithPassword({
        email: email.value.trim(),
        password: password.value
      });
      signIn.disabled = false;
      if (error) message.textContent = "Sign-in failed: " + error.message;
      else { password.value = ""; message.textContent = "Signed in."; }
    });

    signOut.addEventListener("click", async () => {
      const { error } = await client.auth.signOut();
      message.textContent = error ? "Sign-out failed: " + error.message : "Signed out.";
    });
    panel._parts = { description, form, signOut, message };
  }

  function updateAccountPanel() {
    const panel = document.getElementById("account-panel");
    if (!panel) return;
    const { description, form, signOut, message } = panel._parts;
    const isOwner = !!currentUser && currentUser.id === OWNER_UID;
    form.hidden = isOwner;
    signOut.hidden = !currentUser;
    description.textContent = isOwner
      ? "You are signed in as the editor. Everyone can read saved reflections."
      : "Saved reflections are public to read. Sign in with the owner account to edit.";
    if (currentUser && !isOwner) {
      message.textContent = "This account is not authorised to edit reflections.";
    } else if (isOwner) {
      message.textContent = "Signed in. You can now edit and save weekly reflections.";
    }
    renderEditors();
    renderCatPhotoControls();
  }

  function makeEditor(week, page) {
    const host = make("section", "reflection-editor");
    host.dataset.week = String(week);
    host.append(
      make("h2", "", "Week " + week + " reflection"),
      make("p", "editor-intro", "A little space to record what you learned this week.")
    );
    const fields = make("div", "reflection-fields");
    const inputs = {};

    FIELD_INFO.forEach(([key, label, placeholder]) => {
      const wrapper = make("label", "reflection-field");
      wrapper.append(make("span", "", label));
      const input = make("textarea");
      input.rows = 4;
      input.placeholder = placeholder;
      input.setAttribute("aria-label", label);
      input.dataset.field = key;
      wrapper.append(input);
      fields.append(wrapper);
      inputs[key] = input;

      input.addEventListener("input", () => {
        if (!currentUser || currentUser.id !== OWNER_UID) return;
        setStatus(week, "Unsaved changes…", "pending");
        clearTimeout(saveTimers.get(week));
        saveTimers.set(week, setTimeout(() => saveWeek(week), 1000));
      });
    });

    const controls = make("div", "editor-controls");
    const save = make("button", "reflection-button", "Save reflection");
    save.type = "button";
    const status = make("p", "save-status", "Loading reflection…");
    status.setAttribute("role", "status");
    save.addEventListener("click", () => saveWeek(week));
    
    controls.append(save, status);

    const imageSection = make("section", "image-section");
    imageSection.append(
      make("h3", "", "A little visual diary"),
      make("p", "image-intro", "Add a photo that captures this week's journey.")
    );

    const imageForm = make("div", "image-upload-form");

    const imageFile = make("input", "image-file-input");
    imageFile.type = "file";
    imageFile.accept = "image/*";
    imageFile.setAttribute("aria-label", "Choose an image");

    const imageCaption = make("input", "image-caption-input");
    imageCaption.type = "text";
    imageCaption.maxLength = 300;
    imageCaption.placeholder = "Write a short caption…";
    imageCaption.setAttribute("aria-label", "Image caption");

    const uploadButton = make("button", "reflection-button", "Upload image");
    uploadButton.type = "button";

    const imageStatus = make("p", "image-status", "Loading images…");
    imageStatus.setAttribute("role", "status");

    const imageGrid = make("div", "reflection-image-grid");

    uploadButton.addEventListener("click", () => uploadReflectionImage(week));

    imageForm.append(imageFile, imageCaption, uploadButton);
    imageSection.append(imageForm, imageStatus, imageGrid);

    host.append(fields, controls, imageSection);
    page.append(host);

    editors.set(week, {
      host,
      inputs,
      save,
      status,
      imageFile,
      imageCaption,
      uploadButton,
      imageStatus,
      imageGrid
    });
  }

  
  async function loadReflectionImages(week) {
    const editor = editors.get(week);
    if (!editor || !client) return;

    const requestId = (editor.imageLoadRequest || 0) + 1;
    editor.imageLoadRequest = requestId;
    editor.imageStatus.textContent = "Loading images…";
    editor.imageGrid.replaceChildren();

    const { data, error } = await client
      .from("reflection_images")
      .select("id, user_id, week_number, storage_path, caption, created_at")
      .eq("week_number", week)
      .not("storage_path", "like", "%/cats/%")
      .order("created_at", { ascending: true });

    // Authentication can trigger overlapping loads; only the newest result should render.
    if (requestId !== editor.imageLoadRequest) return;

    if (error) {
      editor.imageStatus.textContent = "Could not load images: " + error.message;
      return;
    }

    if (!data || data.length === 0) {
      editor.imageStatus.textContent = "No images added yet.";
      return;
    }

    editor.imageStatus.textContent = "";

    const renderedPaths = new Set();
    data.forEach(item => {
      // Hide duplicate database rows for the same stored file.
      if (renderedPaths.has(item.storage_path)) return;
      renderedPaths.add(item.storage_path);
      const card = make("figure", "reflection-image-card");
      const image = make("img");
      const { data: urlData } = client.storage
        .from("reflection-images")
        .getPublicUrl(item.storage_path);

      image.src = urlData.publicUrl;
      image.alt = item.caption || "Weekly reflection image";
      image.loading = "lazy";
      image.tabIndex = 0;
      image.setAttribute("role", "button");
      image.setAttribute("aria-label", "View larger image: " + image.alt);
      const openImage = () => {
        const lightbox = document.getElementById("image-lightbox");
        lightbox._image.src = image.src;
        lightbox._image.alt = image.alt;
        lightbox._caption.textContent = item.caption || "";
        lightbox.showModal();
      };
      image.addEventListener("click", openImage);
      image.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openImage();
        }
      });
      card.append(image);

      if (item.caption) {
        card.append(make("figcaption", "", item.caption));
      }

      if (currentUser && currentUser.id === OWNER_UID) {
        const remove = make("button", "image-delete-button", "Delete image");
        remove.type = "button";
        remove.addEventListener("click", async () => {
          if (!window.confirm("Delete this image?")) return;

          remove.disabled = true;
          editor.imageStatus.textContent = "Deleting image…";

          const { error: storageError } = await client.storage
            .from("reflection-images")
            .remove([item.storage_path]);

          if (storageError) {
            editor.imageStatus.textContent = "Delete failed: " + storageError.message;
            remove.disabled = false;
            return;
          }

          const { error: recordError } = await client
            .from("reflection_images")
            .delete()
            .eq("id", item.id);

          if (recordError) {
            editor.imageStatus.textContent =
              "The image file was removed, but its database record could not be deleted: " +
              recordError.message;
            return;
          }

          await loadReflectionImages(week);
        });

        card.append(remove);
      }

      editor.imageGrid.append(card);
    });
  }

  async function uploadReflectionImage(week) {
    const editor = editors.get(week);
    if (!editor || !client || !currentUser || currentUser.id !== OWNER_UID) {
      return;
    }

    const file = editor.imageFile.files[0];
    if (!file) {
      editor.imageStatus.textContent = "Please choose an image first.";
      return;
    }

    if (!file.type.startsWith("image/")) {
      editor.imageStatus.textContent = "Please choose an image file.";
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      editor.imageStatus.textContent = "Image is too large. Maximum size is 10 MB.";
      return;
    }

    editor.uploadButton.disabled = true;
    editor.imageStatus.textContent = "Uploading image…";

    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = OWNER_UID + "/week-" + week + "/" +
      Date.now() + "-" + safeName;

    const { error: uploadError } = await client.storage
      .from("reflection-images")
      .upload(path, file, { upsert: false, contentType: file.type });

    if (uploadError) {
      editor.imageStatus.textContent = "Upload failed: " + uploadError.message;
      editor.uploadButton.disabled = false;
      return;
    }

    const { error: recordError } = await client
      .from("reflection_images")
      .insert({
        user_id: currentUser.id,
        week_number: week,
        storage_path: path,
        caption: editor.imageCaption.value.trim()
      });

    if (recordError) {
      await client.storage.from("reflection-images").remove([path]);
      editor.imageStatus.textContent = "Could not save image details: " + recordError.message;
      editor.uploadButton.disabled = false;
      return;
    }

    editor.imageFile.value = "";
    editor.imageCaption.value = "";
    editor.uploadButton.disabled = false;
    editor.imageStatus.textContent = "Image uploaded successfully.";
    await loadReflectionImages(week);
  }

  function prepareEditors() {
    makeAccountPanel();
    makeImageLightbox();
    for (let week = 1; week <= 12; week++) {
      const page = document.querySelector('[data-page="week' + week + '"]');
      if (!page || editors.has(week)) continue;
      // Remove the sample reflection from the original Week 1 page so database
      // content becomes the single source of truth.
      if (week === 1) {
        page.querySelector(".week-detail-top")?.remove();
        page.querySelector(".week-subtitle")?.remove();
        page.querySelector(".reflection-steps")?.remove();
        page.querySelector("blockquote")?.remove();
      }
      page.querySelector(".empty-note")?.remove();
      makeEditor(week, page);
    }
    renderEditors();
  }

  function renderEditors() {
    for (const [week, editor] of editors) {
      const owner = !!currentUser && currentUser.id === OWNER_UID;
      Object.values(editor.inputs).forEach(input => {
        input.readOnly = !owner;
        input.setAttribute("aria-readonly", String(!owner));
      });
      editor.save.hidden = !owner;
      editor.host.classList.toggle("is-readonly", !owner);
      editor.uploadButton.hidden = !owner;
      editor.imageFile.disabled = !owner;
      editor.imageCaption.disabled = !owner;
      if (currentUser && !owner) {
        editor.status.textContent = "Read-only: this account cannot edit reflections.";
      }
    }
  }

  function setWeekCompletion(week, completed) {
    const row = document.querySelector('.week-row[href="#week' + week + '"]');
    if (row) row.classList.toggle("is-complete", completed);
  }

  function applyRow(week, row) {
    const editor = editors.get(week);
    if (!editor) return;
    const values = {};
    FIELD_INFO.forEach(([key]) => {
      values[key] = row?.[key] || "";
      editor.inputs[key].value = values[key];
    });
    savedValues.set(week, values);
    setWeekCompletion(week, FIELD_INFO.some(([key]) => values[key].trim().length > 0));
    setStatus(week, row
      ? "Last saved: " + new Date(row.updated_at).toLocaleString()
      : "No reflection saved yet.", "");
  }

  async function loadWeek(week) {
    if (!client) return;
    setStatus(week, "Loading reflection…");
    const { data, error } = await client
      .from("weekly_reflections")
      .select("week_number,happened,learned,challenges,next_steps,updated_at")
      .eq("week_number", week)
      .maybeSingle();

    if (error) {
      setStatus(week, "Could not load reflection: " + error.message, "error");
      return;
    }
    
    applyRow(week, data);
    await loadReflectionImages(week);
  }

  async function saveWeek(week) {
    if (!client || !currentUser || currentUser.id !== OWNER_UID) {
      setStatus(week, "Sign in with the authorised owner account before saving.", "error");
      return;
    }
    const editor = editors.get(week);
    if (!editor) return;
    clearTimeout(saveTimers.get(week));

    const values = {};
    FIELD_INFO.forEach(([key]) => values[key] = editor.inputs[key].value);
    const previous = savedValues.get(week);
    if (previous && FIELD_INFO.every(([key]) => previous[key] === values[key])) {
      setStatus(week, "Everything is saved.", "saved");
      return;
    }

    editor.save.disabled = true;
    setStatus(week, "Saving…", "pending");
    const { data, error } = await client
      .from("weekly_reflections")
      .upsert({
        user_id: currentUser.id,
        week_number: week,
        ...values
      }, { onConflict: "user_id,week_number" })
      .select("updated_at")
      .single();

    editor.save.disabled = false;
    if (error) {
      setStatus(week, "Save failed: " + error.message + ". Your text remains on this page; try again.", "error");
      return;
    }
    savedValues.set(week, values);
    setWeekCompletion(week, FIELD_INFO.some(([key]) => values[key].trim().length > 0));
    setStatus(week, "Saved successfully at " + new Date(data.updated_at).toLocaleString(), "saved");
  }

  async function loadAllWeeks() {
    for (let week = 1; week <= 12; week++) await loadWeek(week);
  }

  function start() {
    showPage();
    prepareEditors();

    if (!window.supabase?.createClient) {
      document.querySelectorAll(".save-status").forEach(n => n.textContent = "Supabase library did not load. Refresh the page.");
      const catStatus = document.getElementById("cat-photo-status");
      if (catStatus) catStatus.textContent = "Photo storage did not load. Refresh the page.";
      return;
    }
    if (SUPABASE_PUBLISHABLE_KEY === "PASTE_YOUR_SUPABASE_PUBLISHABLE_KEY_HERE") {
      document.querySelectorAll(".save-status").forEach(n => n.textContent = "Setup needed: add your Supabase Publishable key in script.js.");
      const message = document.querySelector(".account-message");
      if (message) message.textContent = "Open script.js and replace PASTE_YOUR_SUPABASE_PUBLISHABLE_KEY_HERE with your Publishable key.";
      const catStatus = document.getElementById("cat-photo-status");
      if (catStatus) catStatus.textContent = "Photo storage setup is needed before photos can be shown.";
      return;
    }

    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
    prepareCatGallery();
    loadCatGallery();
    client.auth.onAuthStateChange((_event, session) => {
      currentUser = session?.user || null;
      updateAccountPanel();
      loadAllWeeks();
    });
    client.auth.getSession().then(({ data }) => {
      currentUser = data.session?.user || null;
      updateAccountPanel();
      loadAllWeeks();
    });
  }

  window.addEventListener("hashchange", showPage);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
