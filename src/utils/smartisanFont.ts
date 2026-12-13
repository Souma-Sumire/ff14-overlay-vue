let loaded = false;

export function ensureSmartisanFont(): void {
  if (loaded || typeof document === "undefined") return;
  loaded = true;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href =
    "//overlay.diemoe.net/font/Smartisan%20Compact%20CNS%20Light/?replaceName=SmartisanHei";
  document.head.appendChild(link);
}
