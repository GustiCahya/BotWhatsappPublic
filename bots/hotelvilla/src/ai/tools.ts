export const hotelTools = [
  {
    type: 'function',
    function: {
      name: 'get_property_info',
      description:
        'Ambil informasi umum properti AERIS Sky Homes: lokasi, jam check-in, jam check-out, persentase DP, rekening transfer, tanggal hari ini (WITA), dan daftar fasilitas properti.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_available_units',
      description:
        'Cek daftar unit villa/penthouse/pavilion yang tersedia berdasarkan jumlah tamu dan/atau rentang tanggal check-in & check-out. Selalu panggil ini saat tamu menanyakan unit kosong atau harga.',
      parameters: {
        type: 'object',
        properties: {
          min_guests: {
            type: 'number',
            description: 'Jumlah minimal tamu (opsional, default 1)',
          },
          check_in: {
            type: 'string',
            description: 'Tanggal check-in format YYYY-MM-DD (opsional)',
          },
          check_out: {
            type: 'string',
            description: 'Tanggal check-out format YYYY-MM-DD (opsional)',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'calculate_quote',
      description:
        'Hitung jumlah malam, total tarif direct booking, selisih hemat dibanding OTA, nominal DP 30%, sisa bayar saat check-in, dan cek bentrok tanggal untuk satu unit tertentu.',
      parameters: {
        type: 'object',
        properties: {
          unit_id: {
            type: 'string',
            description: 'ID atau nama unit (misal hilltop-ridge-villa, sky-penthouse-52, overwater-pavilion, courtyard-garden-villa)',
          },
          check_in: {
            type: 'string',
            description: 'Tanggal check-in format YYYY-MM-DD',
          },
          check_out: {
            type: 'string',
            description: 'Tanggal check-out format YYYY-MM-DD',
          },
        },
        required: ['unit_id', 'check_in', 'check_out'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_booking',
      description:
        'Buat reservasi baru dengan status pending dan generate kode booking AER-xxx serta PDF Invoice DP 30%. Panggil hanya setelah tamu mengonfirmasi nama lengkap, unit, tanggal check-in/check-out, dan jumlah tamu.',
      parameters: {
        type: 'object',
        properties: {
          unit_id: {
            type: 'string',
            description: 'ID unit yang dipilih',
          },
          guest_name: {
            type: 'string',
            description: 'Nama lengkap tamu',
          },
          check_in: {
            type: 'string',
            description: 'Tanggal check-in format YYYY-MM-DD',
          },
          check_out: {
            type: 'string',
            description: 'Tanggal check-out format YYYY-MM-DD',
          },
          guests: {
            type: 'number',
            description: 'Jumlah tamu yang menginap',
          },
          notes: {
            type: 'string',
            description: 'Catatan khusus tamu jika ada (misal jemput bandara, dekorasi, alergi)',
          },
        },
        required: ['unit_id', 'guest_name', 'check_in', 'check_out', 'guests'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_unit_photos',
      description:
        'Kirim foto unit villa/penthouse/pavilion ke WhatsApp tamu. Jika tamu meminta salah satu/rekomendasi/unit tertentu, WAJIB isi unit_id (hanya kirim 1 foto). Isi send_all: true HANYA jika tamu meminta melihat semua unit.',
      parameters: {
        type: 'object',
        properties: {
          unit_id: {
            type: 'string',
            description: 'ID atau nama unit yang dipilih (misal hilltop-ridge-villa, sky-penthouse-52, overwater-pavilion, courtyard-garden-villa)',
          },
          send_all: {
            type: 'boolean',
            description: 'Set true HANYA jika tamu secara eksplisit meminta foto semua unit/kamar (default false, kirim 1 foto saja).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'request_human_handoff',
      description:
        'Alihkan percakapan ke resepsionis/admin manusia dan pause AI jika tamu meminta diskon tambahan di luar tarif, mengajukan komplain, mengirim bukti transfer, atau ada permintaan khusus di luar FAQ.',
      parameters: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            description: 'Alasan singkat eskalasi ke staf resepsionis',
          },
        },
        required: ['reason'],
      },
    },
  },
];
