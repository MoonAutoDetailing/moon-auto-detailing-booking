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

})();
