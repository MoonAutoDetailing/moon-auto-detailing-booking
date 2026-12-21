// Menu dropdowns and the phone menu. (FAQs use <details>, so they work without JavaScript.) All content is in the HTML; this only toggles it.
(function () {
  function closeAll(except) {
    document.querySelectorAll(".nav [aria-expanded=true]").forEach(function (b) {
      if (b === except) return;
      b.setAttribute("aria-expanded", "false");
      var m = document.getElementById(b.getAttribute("aria-controls"));
      if (m) m.classList.remove("open");
    });
  }
  document.querySelectorAll(".nav button[aria-controls]").forEach(function (b) {
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      var m = document.getElementById(b.getAttribute("aria-controls"));
      var open = b.getAttribute("aria-expanded") !== "true";
      closeAll(b);
      b.setAttribute("aria-expanded", String(open));
      m.classList.toggle("open", open);
    });
  });
  document.addEventListener("click", function (e) { if (!e.target.closest(".dropdown")) closeAll(); });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    closeAll();
    var d = document.getElementById("drawer");
    if (d && d.classList.contains("open")) toggleDrawer(false);
  });

  var drawer = document.getElementById("drawer");
  var opener = document.querySelector(".menu-btn");
  function toggleDrawer(open) {
    drawer.classList.toggle("open", open);
    opener.setAttribute("aria-expanded", String(open));
    document.body.style.overflow = open ? "hidden" : "";
    (open ? drawer.querySelector(".close") : opener).focus();
  }
  if (drawer && opener) {
    opener.addEventListener("click", function () { toggleDrawer(true); });
    drawer.querySelector(".close").addEventListener("click", function () { toggleDrawer(false); });
  }

  // Contact hours: bold today's row (New York time), as GoDaddy does.
  var hours = document.querySelector(".hours");
  if (hours) {
    try {
      var wd = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/New_York" }).format(new Date());
      var idx = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(wd);
      var row = hours.querySelector('tr[data-day="' + idx + '"]');
      if (row) row.classList.add("today");
    } catch (e) {}
  }

  // Quote form: send with fetch and show the answer under the button.
  var started = Date.now();
  document.querySelectorAll("form[data-quote]").forEach(function (form) {
    var msg = form.querySelector(".qmsg");
    var btn = form.querySelector("button[type=submit]");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      form.elements.t.value = String(Date.now() - started);
      var data = {};
      new FormData(form).forEach(function (v, k) { data[k] = v; });
      btn.disabled = true;
      msg.textContent = "";
      fetch(form.action, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok, j: j }; }); })
        .then(function (res) {
          if (res.ok) {
            form.classList.add("sent");
            msg.textContent = "Thank you for your inquiry! We will get back to you within 48 hours.";
          } else {
            msg.textContent = (res.j && res.j.message) || "Sorry, your message could not be sent. Please call (518) 496-3691.";
          }
        })
        .catch(function () { msg.textContent = "Sorry, your message could not be sent. Please call (518) 496-3691."; })
        .then(function () { btn.disabled = false; });
    });
  });

  // Review cards: arrows and dots scroll the row of cards.
  document.querySelectorAll("[data-slider]").forEach(function (sl) {
    var track = sl.querySelector(".rtrack");
    var cards = track.children;
    var dots = sl.querySelectorAll(".dot");
    function current() {
      var best = 0, bestD = Infinity, mid = track.scrollLeft + track.clientWidth / 2;
      for (var i = 0; i < cards.length; i++) {
        var c = cards[i].offsetLeft - track.offsetLeft + cards[i].offsetWidth / 2;
        var d = Math.abs(c - mid);
        if (d < bestD) { bestD = d; best = i; }
      }
      return best;
    }
    function go(i) {
      i = (i + cards.length) % cards.length;
      var c = cards[i];
      track.scrollTo({ left: c.offsetLeft - track.offsetLeft - (track.clientWidth - c.offsetWidth) / 2, behavior: "smooth" });
    }
    function mark() {
      var i = current();
      dots.forEach(function (d, k) { if (k === i) d.setAttribute("aria-current", "true"); else d.removeAttribute("aria-current"); });
    }
    sl.querySelector(".prev").addEventListener("click", function () { go(current() - 1); });
    sl.querySelector(".next").addEventListener("click", function () { go(current() + 1); });
    dots.forEach(function (d, k) { d.addEventListener("click", function () { go(k); }); });
    track.addEventListener("scroll", function () { window.requestAnimationFrame(mark); }, { passive: true });
  });

  // "See the Results" gallery: slide to a photo, keep its thumbnail in view, autoplay every 3.5 s
  // (paused while the pointer or keyboard focus is on it, and off for people who ask for less motion).
  document.querySelectorAll("[data-gallery]").forEach(function (g) {
    var track = g.querySelector(".gtrack");
    var slides = track.children;
    var thumbs = g.querySelectorAll(".gthumb");
    var tlist = g.querySelector(".gtlist");
    var n = slides.length, cur = 0, timer = null, hold = false;
    g.classList.add("js");
    function go(i) {
      cur = (i + n) % n;
      // Each photo sits at its distance from the current one, wrapping round, so the last photo
      // shows to the left of the first. A photo that jumps from one end to the other moves without sliding.
      var step = slides[0].getBoundingClientRect().width + 5;
      for (var k = 0; k < n; k++) {
        var off = ((k - cur) % n + n + Math.floor(n / 2)) % n - Math.floor(n / 2);
        var s = slides[k];
        var prev = s._off;
        s.style.transition = prev === undefined || Math.abs(off - prev) > 1 ? "none" : "";
        s.style.transform = "translateX(" + off * step + "px)";
        s._off = off;
        s.classList.toggle("on", k === cur);
      }
      thumbs.forEach(function (t, k) { if (k === cur) t.setAttribute("aria-current", "true"); else t.removeAttribute("aria-current"); });
      if (tlist && thumbs[cur]) {
        var li = thumbs[cur].parentNode;
        var left = li.offsetLeft - tlist.offsetLeft;
        if (left < tlist.scrollLeft || left + li.offsetWidth > tlist.scrollLeft + tlist.clientWidth - 50) tlist.scrollLeft = left;
      }
    }
    g.querySelector(".garrow.prev").addEventListener("click", function () { go(cur - 1); });
    g.querySelector(".garrow.next").addEventListener("click", function () { go(cur + 1); });
    thumbs.forEach(function (t, k) { t.addEventListener("click", function () { go(k); }); });
    var more = g.querySelector(".gtnext");
    if (more) more.addEventListener("click", function () { tlist.scrollLeft += tlist.clientWidth - 80; });
    window.addEventListener("resize", function () { go(cur); });
    var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var delay = +g.getAttribute("data-autoplay") || 0;
    if (delay && !still) {
      timer = setInterval(function () { if (!hold && !document.hidden) go(cur + 1); }, delay);
      g.addEventListener("mouseenter", function () { hold = true; });
      g.addEventListener("mouseleave", function () { hold = false; });
      g.addEventListener("focusin", function () { hold = true; });
      g.addEventListener("focusout", function () { hold = false; });
    }
    go(0);
  });

})();
