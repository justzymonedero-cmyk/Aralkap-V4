const adminSidebar = document.getElementById("sidebar");
const currentAdminPath = normalizeAdminNavigationPath(window.location.pathname);

adminSidebar?.querySelectorAll("nav a.nav-link").forEach((link) => {
  const linkPath = normalizeAdminNavigationPath(new URL(link.href, window.location.href).pathname);
  const isCurrentPage = linkPath === currentAdminPath;
  link.classList.toggle("active", isCurrentPage);
  if (isCurrentPage) {
    link.setAttribute("aria-current", "page");
  } else {
    link.removeAttribute("aria-current");
  }

  link.addEventListener("click", () => {
    adminSidebar.classList.remove("open");
  });
});

function normalizeAdminNavigationPath(pathname) {
  const normalized = pathname.replace(/\/+$/, "").toLowerCase();
  return normalized || "/";
}
