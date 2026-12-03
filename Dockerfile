FROM node:22-alpine

WORKDIR /app

# 先複製 package 檔案，利用 Docker layer cache 加速重複建置
COPY package*.json ./
RUN npm ci --only=production

# 複製其餘程式碼
COPY . .

CMD ["node", "index.js"]
