export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, any>;
      required: string[];
    };
  };
}

export const BOT_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'check_available_slots',
      description:
        'Mengecek ketersediaan slot jam facial/treatment yang masih kosong untuk tanggal tertentu di Klinik Cantik Sehat.',
      parameters: {
        type: 'object',
        properties: {
          date: {
            type: 'string',
            description:
              'Tanggal yang ingin dicek (contoh: "besok", "lusa", "hari ini", atau format "YYYY-MM-DD")',
          },
          treatment_name: {
            type: 'string',
            description: 'Nama treatment yang ditanyakan (default: "Facial")',
          },
        },
        required: ['date'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'book_appointment',
      description:
        'Menyimpan dan mengunci booking slot facial/treatment di Klinik Cantik Sehat setelah pasien menyetujui jam dan menyebutkan nama lengkapnya.',
      parameters: {
        type: 'object',
        properties: {
          patient_name: {
            type: 'string',
            description: 'Nama lengkap atau nama panggilan pasien yang akan treatment',
          },
          appointment_date: {
            type: 'string',
            description: 'Tanggal treatment (contoh: "besok", "lusa", atau "YYYY-MM-DD")',
          },
          appointment_time: {
            type: 'string',
            description: 'Jam slot treatment yang dipilih pasien (contoh: "10:00", "13:00", "16:00")',
          },
          treatment_name: {
            type: 'string',
            description: 'Nama treatment (default: "Facial Treatment")',
          },
          notes: {
            type: 'string',
            description: 'Catatan tambahan atau keluhan singkat pasien jika ada',
          },
        },
        required: ['patient_name', 'appointment_date', 'appointment_time'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_or_reschedule_appointment',
      description:
        'Membatalkan jadwal booking atau mengubah jadwal (reschedule) ke tanggal/jam baru di Klinik Cantik Sehat.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['cancel', 'reschedule'],
            description: 'Tindakan yang diminta pasien: "cancel" untuk membatalkan, "reschedule" untuk pindah jadwal',
          },
          new_date: {
            type: 'string',
            description: 'Tanggal baru jika tindakan adalah reschedule',
          },
          new_time: {
            type: 'string',
            description: 'Jam baru jika tindakan adalah reschedule (contoh: "10:00", "13:00", "16:00")',
          },
          booking_code: {
            type: 'string',
            description: 'Kode booking jika pasien menyebutkannya (contoh: KCS-2026-1234)',
          },
          reason: {
            type: 'string',
            description: 'Alasan pembatalan atau perubahan jadwal',
          },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_customer_memory',
      description:
        'Menyimpan preferensi, tipe kulit, atau catatan penting pasien ke memori permanen agar diingat di masa depan (contoh: jenis kulit sensitif, alergi serum tertentu).',
      parameters: {
        type: 'object',
        properties: {
          key: {
            type: 'string',
            description: 'Kategori catatan (contoh: "skin_type", "allergies", "preferred_beautician", "general_note")',
          },
          value: {
            type: 'string',
            description: 'Isi catatan pasien',
          },
        },
        required: ['key', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_invoice_pdf',
      description:
        'Mengirimkan file invoice PDF resmi ke chat WhatsApp pasien jika pasien meminta invoice atau mengatakan invoice belum terkirim.',
      parameters: {
        type: 'object',
        properties: {
          booking_code: {
            type: 'string',
            description: 'Kode booking jika pasien menyebutkannya (opsional).',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'transfer_to_human_agent',
      description:
        'Mengalihkan percakapan ke admin manusia ketika pasien meminta bicara langsung dengan admin/orang, atau ada keluhan medis khusus di luar kemampuan bot.',
      parameters: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            description: 'Alasan pengalihan ke admin manusia.',
          },
        },
        required: ['reason'],
      },
    },
  },
];
