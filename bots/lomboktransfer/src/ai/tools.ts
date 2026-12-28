export const BOT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'check_route_price',
      description: 'Check official fixed price, estimated duration, and vehicle details for a transfer route from lomboktransfer.com/routes',
      parameters: {
        type: 'object',
        properties: {
          origin: {
            type: 'string',
            description: 'Pickup location (e.g. "Lombok Airport", "Kuta", "Senggigi", "Bangsal", "Mataram")',
          },
          destination: {
            type: 'string',
            description: 'Dropoff destination (e.g. "Kuta", "Senggigi", "Teluk Nare", "Sembalun", "Gili Trawangan")',
          },
          pickup_time: {
            type: 'string',
            description: 'Optional pickup time in HH:mm format (e.g. "23:30" or "09:00") to calculate 20% night surcharge if applicable (23:00 - 05:00)',
          },
        },
        required: ['origin', 'destination'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_popular_routes',
      description: 'Get a list of popular transfer routes and baseline prices from Lombok Transfer',
      parameters: {
        type: 'object',
        properties: {
          filter: {
            type: 'string',
            enum: ['airport', 'all'],
            description: 'Filter by airport transfers or all routes',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_booking',
      description: 'Create an official booking in Lombok Transfer system once guest has confirmed all trip details',
      parameters: {
        type: 'object',
        properties: {
          guest_name: {
            type: 'string',
            description: 'Full name of the passenger / lead guest',
          },
          trip_date: {
            type: 'string',
            description: 'Date of the trip in YYYY-MM-DD format (e.g. "2026-09-16")',
          },
          pickup_time: {
            type: 'string',
            description: 'Time of pickup in HH:mm format (e.g. "10:30")',
          },
          pickup_address: {
            type: 'string',
            description: 'Full pickup address, airport terminal, or hotel name',
          },
          dropoff_address: {
            type: 'string',
            description: 'Destination hotel name, villa, harbor, or address',
          },
          route_id: {
            type: 'string',
            description: 'ID of the route if matched from check_route_price',
          },
          price: {
            type: 'number',
            description: 'Total agreed price in IDR (integer)',
          },
          total_passengers: {
            type: 'number',
            description: 'Number of passengers (default 1, max 4 for standard car)',
          },
          total_luggage: {
            type: 'number',
            description: 'Number of large suitcases/bags',
          },
          flight_number: {
            type: 'string',
            description: 'Flight number (e.g. "GA432", "JT654") if airport pickup',
          },
          notes: {
            type: 'string',
            description: 'Any special requests (child seat, surfboards, extra stops)',
          },
        },
        required: ['guest_name', 'trip_date', 'pickup_time', 'pickup_address', 'dropoff_address', 'price'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'transfer_to_human_agent',
      description: 'Silently escalate the conversation to a human support admin at Lombok Transfer (e.g. when route is unlisted, price is not found in catalog, requested by guest, complex custom charter, or complaint). The bot stays silent and hands off to human.',
      parameters: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            description: 'Brief reason for handoff to human agent (e.g. "Unlisted route: Tetebatu to Sekotong", "Guest requested human support")',
          },
        },
        required: ['reason'],
      },
    },
  },
];

