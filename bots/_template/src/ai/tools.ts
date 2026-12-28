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
      name: 'save_customer_memory',
      description:
        'Menyimpan fakta, preferensi, atau catatan permanen tentang tamu/pelanggan ke memori SQLite agar bot selalu mengingatnya di percakapan berikutnya (misal: nama panggilan, preferensi produk, hobi, alergi, kebiasaan, dsb).',
      parameters: {
        type: 'object',
        properties: {
          key: {
            type: 'string',
            description:
              'Kategori atau kata kunci memori (contoh: "preferred_name", "product_preference", "family_members", "habit", "note")',
          },
          value: {
            type: 'string',
            description:
              'Isi fakta/preferensi yang diutarakan pelanggan (contoh: "Suka dipanggil Bu Rini", "Lebih suka tipe deluxe", "Pernah komplain suara bising")',
          },
        },
        required: ['key', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'transfer_to_human_agent',
      description:
        'Mengalihkan percakapan ke admin manusia ketika pelanggan meminta berbicara dengan admin/manusia, atau ketika ada pertanyaan khusus yang di luar cakupan bot. Bot akan diam total dan admin yang melanjutkan percakapan.',
      parameters: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            description: 'Alasan pengalihan ke agen manusia.',
          },
        },
        required: ['reason'],
      },
    },
  },
];
