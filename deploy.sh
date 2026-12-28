#!/bin/bash
set -e

echo "=========================================="
echo "🚀 [Deploy] WhatsApp Multi-Bot Hub"
echo "=========================================="

echo "📥 1. Pulling latest updates from GitHub..."
git pull origin main

echo "🔨 2. Rebuilding and starting containers..."
docker compose up -d --build --remove-orphans

echo "🩺 3. Checking running containers..."
docker compose ps

echo "=========================================="
echo "✅ [Deploy] All bots updated successfully!"
echo "=========================================="
