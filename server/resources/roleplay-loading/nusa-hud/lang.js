/* Two languages. The Indonesian text is the key, so a line without a translation still
 * reads correctly. Names of places and players are never translated. */
window.NusaLang = (() => {
  'use strict';
  const EN = {
    // HUD
    'Uang dan pekerjaan': 'Money and job', 'Tombol bicara': 'Talk button', 'Tombol chat': 'Chat button', 'Tombol menu': 'Menu button',
    'Jarak suara': 'Voice range', 'Progres kerja': 'Task progress', 'Pemberitahuan': 'Notices', 'Kondisi karakter': 'Character status',
    'Kompas dan lokasi': 'Compass and place', 'Unduhan': 'Downloads', 'Tahan untuk bicara': 'Hold to talk', 'Buka chat': 'Open chat',
    'Buka menu': 'Open menu', 'Buka peta': 'Open map', 'Ubah jarak suara': 'Change voice range', 'Pekerjaan berjalan': 'Task in progress',
    'Kendaraan': 'Vehicle', 'km/j': 'km/h', 'Batal': 'Cancel', 'Terputus dari server. Mencoba lagi...': 'Disconnected from the server. Trying again...',
    'Suara': 'Sound', 'Kesehatan': 'Health', 'Rompi': 'Armour', 'Kenyang': 'Food', 'Minum': 'Water', 'Stres': 'Stress',
    'Sedang bicara': 'Talking', 'Mikrofon mati': 'Microphone off', 'Bisik': 'Whisper', 'Normal': 'Normal', 'Teriak': 'Shout',
    'Bekerja': 'Working', 'Ambil upah': 'Collect pay', 'Pekerjaan selesai.': 'Task finished.', 'Pekerjaan dibatalkan.': 'Task cancelled.',
    'Upah gagal diambil.': 'Could not collect the pay.', 'Gagal membatalkan.': 'Could not cancel.', 'Jarak suara gagal diubah.': 'Could not change the voice range.',
    'Warga': 'Citizen', 'Pesan terkirim': 'Message sent', 'Pesan pribadi': 'Private message',
    'Mengunduh': 'Downloading', 'Selesai diunduh': 'Downloaded', 'Gagal mengunduh': 'Could not load',
    'Utara': 'North', 'Timur Laut': 'Northeast', 'Timur': 'East', 'Tenggara': 'Southeast', 'Selatan': 'South', 'Barat Daya': 'Southwest', 'Barat': 'West', 'Barat Laut': 'Northwest',
    // HUD editor
    'Atur HUD': 'Edit HUD', 'Sentuh satu bagian, lalu geser.': 'Touch a part, then drag it.', 'Perkecil': 'Make smaller', 'Perbesar': 'Make bigger',
    'Kecilkan': 'Smaller', 'Besarkan': 'Bigger', 'Sembunyikan': 'Hide', 'Tampilkan': 'Show', 'Kembalikan': 'Put back', 'Atur tombol game': 'Edit game buttons',
    'Reset semua': 'Reset all', 'Simpan': 'Save', 'Contoh': 'Example', 'Baris chat muncul di sini.': 'Chat lines appear here.', 'Contoh pesan server.': 'Example server message.',
    '- Contoh -': '- Example -', 'Pemberitahuan muncul di sini.': 'Notices appear here.', 'Contoh pekerjaan': 'Example task',
    // Menu
    'Lanjut bermain': 'Resume', 'Peta': 'Map', 'Grafis': 'Graphics', 'Umum': 'General', 'Kontrol': 'Controls', 'Pekerjaan': 'Jobs', 'Tas dan toko': 'Bag and shop',
    'Kembali ke daftar menu': 'Back to the menu list', 'Kembali ke menu': 'Back to the menu', 'Peta kota': 'City map', 'Peta kota, buka layar penuh': 'City map, open full screen',
    'Perbesar peta': 'Zoom in', 'Perkecil peta': 'Zoom out', 'Posisi saya': 'My position', 'Hapus tanda': 'Remove marker',
    'Ketuk peta untuk memasang tanda tujuan.': 'Tap the map to set a destination.',
    'Gambar peta belum ada di aplikasi ini. Perbarui aplikasi untuk melihatnya.': 'This app has no map pictures yet. Update the app to see them.',
    'Perubahan langsung terlihat di sini.': 'Changes show here right away.', 'sebelumnya': 'previous', 'berikutnya': 'next', 'Atur': 'Edit',
    // Settings
    'Kualitas keseluruhan': 'Overall quality', 'Jarak pandang': 'View distance', 'Tampilkan FPS': 'Show FPS', 'Cahaya dan bayangan': 'Light and shadow',
    'Bayangan': 'Shadows', 'Kelembutan bayangan': 'Shadow softness', 'Bayangan panjang': 'Long shadows', 'Bayangan sudut (AO)': 'Ambient occlusion', 'Pantulan': 'Reflections',
    'Air': 'Water', 'Gambar': 'Picture', 'Efek kamera': 'Camera effects', 'Haluskan tepi (FXAA)': 'Smooth edges (FXAA)', 'Ketajaman tekstur miring': 'Anisotropic filtering',
    'Tesselasi': 'Tessellation', 'Latar kabur (DoF)': 'Depth of field', 'Blur gerak': 'Motion blur', 'Isi kota': 'City life', 'Kepadatan kota': 'City density',
    'Ragam warga dan mobil': 'People and car variety', 'Detail jarak jauh': 'Distance detail', 'Detail jarak ekstra': 'Extra distance detail', 'Tekstur HD saat terbang': 'HD textures while flying',
    'Berlaku setelah game dibuka lagi': 'Applies after restarting the game', 'Tekstur': 'Textures', 'Shader': 'Shaders', 'Partikel': 'Particles', 'Rumput': 'Grass',
    'Rendah': 'Low', 'Sedang': 'Medium', 'Tinggi': 'High', 'Sangat tinggi': 'Very high', 'Ultra': 'Ultra', 'Kustom': 'Custom', 'Mati': 'Off', 'Penuh': 'Full',
    'Tajam': 'Sharp', 'Lembut': 'Soft', 'Lebih lembut': 'Softer', 'Paling lembut': 'Softest',
    // Appearance editor and floating buttons
    'Aksesoris': 'Accessories', 'Alis': 'Eyebrows', 'Anting': 'Earrings', 'Atasan': 'Top',
    'Badan': 'Body', 'Bagian penampilan': 'Look sections', 'Baju': 'Clothes', 'Bayar': 'Pay', 'Bekas matahari': 'Sun damage',
    'Belahan dagu': 'Chin cleft', 'Bukaan mata': 'Eye opening', 'Bulu dada': 'Chest hair', 'Celana': 'Trousers',
    'Coba dulu, bayar saat disimpan.': 'Try things on, pay when you save.',
    'Coba sepuasnya. Uang dipotong saat kamu menekan Bayar.': 'Try as much as you like. You pay when you press Pay.', 'Dibayar': 'Paid',
    'Gaya rambut': 'Hairstyle', 'Gelang': 'Bracelet', 'Geser di sini untuk memutar karakter': 'Drag here to turn your character',
    'Geser untuk memutar karakter': 'Drag to turn your character', 'Gratis, sekali untuk karakter ini': 'Free, once for this character',
    'Jam': 'Watch', 'Jenggot': 'Beard', 'Jenis kelamin': 'Sex', 'Kacamata': 'Glasses', 'Kaki': 'Legs', 'Kalung dan dasi': 'Necklace and tie',
    'Kamera': 'Camera', 'Kaos dalam': 'Undershirt', 'Kulit': 'Skin', 'Laki-laki': 'Male', 'Lebar dagu': 'Chin width', 'Lebar hidung': 'Nose width',
    'Lebar pipi': 'Cheek width', 'Lebar rahang': 'Jaw width', 'Lebar tulang pipi': 'Cheekbone width', 'Lengan': 'Arms',
    'Lengkung batang hidung': 'Nose bridge curve', 'Lipstik': 'Lipstick', 'Maju alis': 'Brow depth', 'Masker': 'Mask',
    'Memuat penampilan...': 'Loading your look...', 'Menyimpan...': 'Saving...', 'Mirip ayah': 'Like father', 'Noda': 'Blemishes',
    'Noda badan': 'Body blemishes', 'Noda badan bawah': 'Lower body blemishes', 'Operasi wajah': 'Face surgery', 'Orang tua': 'Parents',
    'Panjang dagu': 'Chin length', 'Panjang rahang': 'Jaw length', 'Panjang ujung hidung': 'Nose tip length', 'Penampilan': 'Look',
    'Penampilan belum bisa dimuat. Tutup lalu coba lagi.': 'Your look could not load. Close and try again.', 'Penampilan tersimpan.': 'Look saved.',
    'Penuaan': 'Ageing', 'Perempuan': 'Female', 'Perona pipi': 'Blush', 'Potong rambut': 'Haircut', 'Putar ke kanan': 'Turn right',
    'Putar ke kiri': 'Turn left', 'Rambut': 'Hair', 'Riasan': 'Makeup', 'Riasan mata': 'Eye makeup', 'Sepatu': 'Shoes',
    'Server menolak. Coba lagi.': 'The server refused. Try again.', 'Simpan penampilan': 'Save look', 'Tahan untuk membuka': 'Hold to open',
    'Tahi lalat dan bintik': 'Moles and freckles', 'Tas': 'Bag', 'Tebal bibir': 'Lip thickness', 'Tebal leher': 'Neck thickness',
    'Tempat ini belum bisa dibuka.': 'This place cannot open yet.', 'Tidak ada': 'None', 'Tinggi alis': 'Brow height',
    'Tinggi batang hidung': 'Nose bridge height', 'Tinggi tulang pipi': 'Cheekbone height', 'Tinggi ujung hidung': 'Nose tip height', 'Topi': 'Hat',
    'Total': 'Total', 'Tubuh': 'Body type', 'Turun dagu': 'Chin drop', 'Turun ujung hidung': 'Nose tip drop', 'Wajah': 'Face',
    'Wajah ayah': 'Father\'s face', 'Wajah ibu': 'Mother\'s face', 'Wajah, rambut dan baju pertamamu': 'Your first face, hair and clothes',
    'Warna kulit': 'Skin tone', 'Warna kulit wajah': 'Complexion', 'Warna mata': 'Eye colour', 'Warna rambut': 'Hair colour',
    'Warna sorotan': 'Highlight colour', 'warna': 'colour', 'tebal': 'strength', 'Toko baju': 'Clothes shop', 'Barber': 'Barber',
    'Klinik operasi wajah': 'Face surgery clinic', 'Penampilan sudah disimpan.': 'Look already saved.',
    'Panel admin': 'Admin panel', 'Aksi tidak dikenal.': 'Unknown action.', 'Buat penampilan': 'Create your look', 'Wajah, rambut, warna kulit': 'Face, hair, skin tone', 'Oksigen': 'Oxygen', 'Info perangkat': 'Device info', 'Suhu normal': 'Normal temperature', 'Agak hangat': 'Slightly warm', 'Panas': 'Hot', 'Sangat panas': 'Very hot', 'FPS dihitung...': 'Counting FPS...',
    'Bahasa': 'Language', 'Layar': 'Screen', 'Kecerahan': 'Brightness', 'Radar': 'Radar', 'Rute GPS': 'GPS route', 'Efek suara': 'Sound effects', 'Musik dan radio': 'Music and radio', 'Jarak bicara': 'Voice range',
    'Kecepatan kamera': 'Camera speed', 'Kepekatan tombol': 'Button opacity', 'Lari': 'Sprint', 'Tahan': 'Hold', 'Ketuk': 'Tap', 'Otomatis': 'Automatic', 'Analog tetap di tempat': 'Fixed stick',
    'Geser tombol tembak untuk membidik': 'Slide the fire button to aim', 'Setir': 'Steering', 'Analog': 'Stick', 'Panah': 'Arrows', 'Setir dengan memiringkan HP': 'Steer by tilting the phone',
    'Getar': 'Vibration', 'Posisi dan ukuran tombol': 'Button position and size',
    'Setelan game hanya bisa diubah di aplikasi NusaBay versi terbaru.': 'Game settings need the latest NusaBay app.',
    'Sebagian setelan belum bisa dibaca dari game.': 'Some settings could not be read from the game yet.',
    'Setelan game gagal dibaca. Tutup menu lalu buka lagi setelah karaktermu masuk kota.': 'Could not read the game settings. Close the menu and open it again once your character is in the city.',
    'Membaca setelan dari game...': 'Reading the game settings...',
    // Work and bag
    'Sedang bertugas': 'On duty', 'Di luar tugas': 'Off duty', 'Selesai tugas': 'Go off duty', 'Mulai tugas': 'Go on duty', 'Mulai': 'Start', 'Pakai': 'Use', 'Beli': 'Buy',
    'Status tugas gagal diubah.': 'Could not change your duty.', 'Pekerjaan gagal dimulai.': 'Could not start the task.', 'Barang gagal dipakai.': 'Could not use the item.', 'Pembelian gagal.': 'The purchase failed.',
    'Selesaikan pekerjaan yang sedang berjalan dulu.': 'Finish the running task first.', 'Belum ada pekerjaan yang bisa diambil sekarang.': 'No tasks to take right now.',
    'Makan, minum, obat': 'Food, drinks, medicine', 'Tas kamu tidak berisi makanan, minuman, atau obat.': 'Your bag has no food, drinks or medicine.', 'Minimarket terdekat': 'Nearest shop',
    'HUD belum terhubung.': 'The HUD is not connected yet.', 'Server tidak menjawab.': 'The server did not answer.', 'Jawaban server tidak dikenal.': 'The server sent an unknown answer.',
    // From the server
    'Antar paket': 'Deliver parcels', 'Angkut sampah': 'Haul rubbish', 'Memancing': 'Go fishing', 'Servis kendaraan': 'Repair vehicles', 'Periksa pasien klinik': 'Treat clinic patients', 'Patroli wilayah': 'Patrol the area',
    'Air Mineral': 'Water', 'Jus': 'Juice', 'Roti': 'Bread', 'Makanan': 'Meal', 'Perban': 'Bandage', 'Ponsel': 'Phone', 'HT': 'Radio', 'SIM': 'Driving licence',
    'Pekerjaan ini bukan untuk profesimu.': 'This task is not for your profession.', 'Kamu sedang tidak bertugas.': 'You are off duty.', 'Kamu tidak bisa bekerja saat tidak sadarkan diri.': 'You cannot work while unconscious.',
    'Pekerjaan tidak ditemukan atau sudah selesai.': 'That task was not found or is already done.', 'Pekerjaan tidak ditemukan atau sudah dibatalkan.': 'That task was not found or was cancelled.', 'Pekerjaan tidak dikenal.': 'Unknown task.',
    'kamu tidak sadarkan diri.': 'you are unconscious.', 'kamu terlalu jauh dari lokasi kerja.': 'you went too far from the work site.', 'kamu tumbang.': 'you went down.',
    'Barang itu tidak dijual di minimarket.': 'That item is not sold here.', 'Posisimu belum terbaca. Coba lagi sebentar.': 'Your position is not known yet. Try again shortly.', 'Kamu harus berada di dalam minimarket.': 'You must be inside a shop.',
    'Terlalu cepat. Tunggu sebentar.': 'Too fast. Wait a moment.', 'Tidak ada koneksi ke server.': 'No connection to the server.', 'Alamat server tidak valid.': 'The server address is not valid.', 'Pesan gagal dikirim.': 'The message could not be sent.',
    'Kondisi tubuh': 'Your body', 'Pengumuman': 'Announcement', 'Notifikasi': 'Notice', 'Kamu mulai lapar. Cari makan.': 'You are getting hungry. Find food.',
    'Kamu kelaparan. Segera makan sebelum kesehatanmu turun.': 'You are starving. Eat before your health drops.', 'Kamu mulai haus. Cari minum.': 'You are getting thirsty. Find a drink.',
    'Kamu dehidrasi. Segera minum sebelum kesehatanmu turun.': 'You are dehydrated. Drink before your health drops.', 'Kamu pingsan karena kelaparan atau kehausan. Tunggu bantuan medis.': 'You passed out from hunger or thirst. Wait for medics.',
  };
  // Lines with a value inside. $1 is translated too when it is itself a known line.
  const LINES = [
    [/^Selesai\. Kamu dibayar \$(.+)\.$/, 'Done. You were paid $$$1.'], [/^(\d+) detik, \$(.+)$/, '$1 seconds, $$$2'], [/^(\d+) dtk$/, '$1 s'],
    [/^Punya (\d+)$/, 'You have $1'], [/^(.+) dipakai\.$/, '$1 used.'], [/^(.+) masuk ke tas\.$/, '$1 is in your bag.'],
    [/^menghadap (.+)$/, 'facing $1'], [/^(.+) ke (utara|timur laut|timur|tenggara|selatan|barat daya|barat|barat laut)$/, '$1 to the $2'],
    [/^(\d+) siap$/, '$1 ready'], [/^(\d+) barang$/, '$1 items'],
    [/^Pekerjaan dibatalkan: (.+)$/, 'Task cancelled: $1'], [/^Pekerjaan ini baru bisa diambil lagi dalam (\d+) detik\.$/, 'You can take this task again in $1 seconds.'],
    [/^Upah kerjamu sudah mencapai batas (.+) per jam\. Coba lagi nanti\.$/, 'Your pay reached the limit of $1 per hour. Try again later.'],
    [/^Pekerjaan belum selesai\. Tunggu (\d+) detik lagi\.$/, 'The task is not finished. Wait $1 more seconds.'], [/^Permintaan ditolak server \((\d+)\)\.$/, 'The server refused the request ($1).'],
  ];
  const KEY = 'nusabay.lang.v1', codes = ['id', 'en'], names = { id: 'Indonesia', en: 'English' };
  let code = 'id';
  try { const saved = localStorage.getItem(KEY); if (codes.includes(saved)) code = saved; } catch (_) { /* native keeps its own copy */ }
  const lower = {};
  for (const k of ['Utara', 'Timur Laut', 'Timur', 'Tenggara', 'Selatan', 'Barat Daya', 'Barat', 'Barat Laut']) lower[k.toLowerCase()] = EN[k].toLowerCase();

  function t(text) {
    if (code === 'id' || text == null) return text;
    const s = String(text);
    if (Object.prototype.hasOwnProperty.call(EN, s)) return EN[s];
    if (lower[s]) return lower[s];
    for (const [rx, to] of LINES) {
      const m = rx.exec(s);
      if (m) return to.replace(/\$\$|\$(\d)/g, (all, n) => (all === '$$' ? '$' : t(m[n])));
    }
    return s;
  }
  // The page's own text, remembered in Indonesian so it can be switched back and forth.
  const kept = [];
  function collect(root) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const n = walk.currentNode, s = n.nodeValue.trim(); if (EN[s] && n.parentNode.tagName !== 'SCRIPT') kept.push([(v) => { n.nodeValue = v; }, s, n]); }
    for (const el of root.querySelectorAll('[aria-label],[data-name]')) for (const a of ['aria-label', 'data-name']) {
      const s = el.getAttribute(a); if (s && EN[s]) kept.push([(v) => el.setAttribute(a, v), s, el]);
    }
  }
  function apply() { document.documentElement.lang = code; for (const [put, s, n] of kept) if (n.isConnected) put(t(s)); }
  collect(document.body); apply();
  return {
    t, codes, names,
    get code() { return code; },
    set(next) {
      if (!codes.includes(next) || next === code) return false;
      code = next;
      try { localStorage.setItem(KEY, code); } catch (_) { /* as above */ }
      apply(); return true;
    },
  };
})();
