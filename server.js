import "dotenv/config";

import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import path from "path";
import { fileURLToPath } from "url";
import webpush from "web-push";
import crypto from "crypto";


/* =========================================
   ОСНОВНЫЕ НАСТРОЙКИ
========================================= */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

const PORT =
  process.env.PORT || 3000;


/* =========================================
   EXPRESS
========================================= */

app.use(
  express.json()
);

app.use(
  express.static(
    path.join(
      __dirname,
      "public"
    )
  )
);


/* =========================================
   VAPID
========================================= */

const vapidPublicKey =
  process.env.VAPID_PUBLIC_KEY;

const vapidPrivateKey =
  process.env.VAPID_PRIVATE_KEY;


if (
  !vapidPublicKey ||
  !vapidPrivateKey
) {

  console.error("");
  console.error(
    "❌ VAPID-ключи не найдены!"
  );
  console.error(
    "Проверь файл .env"
  );
  console.error("");

  process.exit(1);
}


webpush.setVapidDetails(
  "mailto:crypto-alert@example.com",
  vapidPublicKey,
  vapidPrivateKey
);


console.log("");
console.log(
  "🔑 VAPID подключён"
);
console.log("");



/* =========================================
   ПОДПИСКИ
========================================= */

/*
  Здесь хранится:

  subscription
  symbol
  threshold
  lastPrice

  Для каждой подписки
  существует только одна
  актуальная настройка.
*/

const subscriptions =
  new Map();



/* =========================================
   GET VAPID PUBLIC KEY
========================================= */

app.get(
  "/api/vapid-public-key",
  (req, res) => {

    res.json({

      publicKey:
        vapidPublicKey

    });

  }
);



/* =========================================
   СОХРАНЕНИЕ PUSH-ПОДПИСКИ
========================================= */

app.post(
  "/api/subscribe",
  (req, res) => {

    try {

      const {
        subscription,
        symbol,
        threshold
      } = req.body;


      /* Проверяем subscription */

      if (
        !subscription ||
        !subscription.endpoint
      ) {

        return res.status(400).json({

          error:
            "Некорректная Push-подписка"

        });

      }


      /* Монета */

      const newSymbol =
        String(
          symbol || "BTCUSDT"
        )
          .toUpperCase()
          .replace(
            /[^A-Z0-9]/g,
            ""
          );


      /* Порог */

      const newThreshold =
        Number(threshold);


      if (
        !Number.isFinite(
          newThreshold
        ) ||
        newThreshold <= 0
      ) {

        return res.status(400).json({

          error:
            "Порог должен быть больше 0"

        });

      }


      /*
        У каждой Push-подписки
        будет уникальный ID.
      */

      const id =
        crypto
          .createHash("sha256")
          .update(
            subscription.endpoint
          )
          .digest("hex");


      /*
        Сохраняем НОВУЮ настройку.

        Важно:
        старая настройка этого
        устройства полностью
        заменяется.
      */

      subscriptions.set(
        id,
        {

          subscription,

          symbol:
            newSymbol,

          threshold:
            newThreshold,

          /*
            Цена будет установлена
            при следующем получении
            цены Binance.
          */

          lastPrice:
            null

        }
      );


      console.log("");
      console.log(
        "================================"
      );
      console.log(
        "🔔 НОВАЯ НАСТРОЙКА"
      );
      console.log(
        `🪙 Монета: ${newSymbol}`
      );
      console.log(
        `📏 Порог: ${newThreshold} USDT`
      );
      console.log(
        "================================"
      );
      console.log("");


      res.json({

        success:
          true,

        symbol:
          newSymbol,

        threshold:
          newThreshold

      });


    } catch (error) {

      console.error(
        "❌ Ошибка /api/subscribe:",
        error
      );


      res.status(500).json({

        error:
          "Ошибка сохранения подписки"

      });

    }

  }
);

/* =========================================
   ОТКЛЮЧЕНИЕ PUSH
========================================= */

app.post(
  "/api/unsubscribe",
  (req, res) => {

    try {

      const {
        endpoint
      } = req.body;


      if (!endpoint) {

        return res.status(400).json({
          error:
            "Endpoint не указан"
        });

      }


      const id =
        crypto
          .createHash("sha256")
          .update(endpoint)
          .digest("hex");


      const deleted =
        subscriptions.delete(id);


      console.log("");

      if (deleted) {

        console.log(
          "🔕 Push-подписка удалена"
        );

      } else {

        console.log(
          "ℹ️ Push-подписка уже отсутствовала"
        );

      }

      console.log("");


      res.json({
        success: true
      });


    } catch (error) {

      console.error(
        "❌ Ошибка отключения:",
        error
      );


      res.status(500).json({
        error:
          "Ошибка отключения уведомлений"
      });

    }

  }
);


/* =========================================
   BINANCE
========================================= */

const marketConnections =
  new Map();



function connectToBinance(
  symbol
) {

  symbol =
    String(symbol)
      .toUpperCase()
      .replace(
        /[^A-Z0-9]/g,
        ""
      );


  /*
    Если уже подключены —
    второй WebSocket не создаём.
  */

  if (
    marketConnections.has(symbol)
  ) {

    return;

  }


  const url =
    `wss://stream.binance.com:9443/ws/${symbol.toLowerCase()}@trade`;


  console.log(
    `📡 Подключаю Binance: ${symbol}`
  );


  const socket =
    new WebSocket(url);


  marketConnections.set(
    symbol,
    socket
  );


  socket.on(
    "open",
    () => {

      console.log(
        `✅ Binance подключён: ${symbol}`
      );

    }
  );


  socket.on(
    "message",
    raw => {

      try {

        const data =
          JSON.parse(
            raw.toString()
          );


        /*
          Нас интересуют только
          реальные сделки.
        */

        if (
          data.e !== "trade"
        ) {

          return;

        }


        const price =
          Number(data.p);


        if (
          !Number.isFinite(price)
        ) {

          return;

        }


        /*
          Отправляем текущую цену
          браузеру.
        */

        broadcast({

          type:
            "price",

          symbol,

          price

        });


        /*
          Проверяем уведомления.
        */

        checkAlerts(
          symbol,
          price
        );


      } catch (error) {

        console.error(
          "❌ Ошибка обработки Binance:",
          error
        );

      }

    }
  );


  socket.on(
    "error",
    error => {

      console.error(
        `❌ Binance ${symbol}:`,
        error.message
      );

    }
  );


  socket.on(
    "close",
    () => {

      marketConnections.delete(
        symbol
      );


      console.log(
        `🔄 Binance ${symbol} отключён`
      );


      /*
        Автоматическое
        переподключение.
      */

      setTimeout(
        () => {

          connectToBinance(
            symbol
          );

        },
        3000
      );

    }
  );

}



/* =========================================
   ПРОВЕРКА УВЕДОМЛЕНИЙ
========================================= */

async function checkAlerts(
  symbol,
  price
) {

  /*
    Проверяем каждую
    активную подписку.
  */

  for (
    const [id, client]
    of subscriptions
  ) {


    /*
      Эта настройка относится
      к другой монете.
    */

    if (
      client.symbol !== symbol
    ) {

      continue;

    }


    /*
      Первую полученную цену
      используем как точку отсчёта.

      Никакого уведомления
      при этом НЕ отправляем.
    */

    if (
      client.lastPrice === null
    ) {

      client.lastPrice =
        price;


      console.log(
        `📍 Точка отсчёта ${symbol}: ${price}`
      );


      continue;

    }


    /*
      Считаем реальное изменение
      от точки отсчёта.
    */

    const difference =
      price -
      client.lastPrice;


    const absoluteDifference =
      Math.abs(
        difference
      );


    /*
      САМАЯ ВАЖНАЯ ПРОВЕРКА.

      Например:

      threshold = 100

      difference = 0.5
        → ничего

      difference = 50
        → ничего

      difference = 99.99
        → ничего

      difference = 100
        → уведомление
    */

    if (
      absoluteDifference <
      client.threshold
    ) {

      continue;

    }


    /*
      Определяем направление.
    */

    const direction =
      difference > 0
        ? "📈 Рост"
        : "📉 Падение";


    /*
      Текст уведомления.
    */

    const payload = {

      title:
        `${direction}: ${symbol}`,

      body:
        `Цена: ${price}\n` +
        `Изменение: ${
          difference.toFixed(8)
        } USDT`

    };


    console.log("");
    console.log(
      "================================"
    );
    console.log(
      `🔔 СИГНАЛ ${symbol}`
    );
    console.log(
      `💰 Текущая цена: ${price}`
    );
    console.log(
      `📍 Точка отсчёта: ${client.lastPrice}`
    );
    console.log(
      `📊 Изменение: ${difference}`
    );
    console.log(
      `📏 Требовалось: ${client.threshold}`
    );
    console.log(
      "================================"
    );
    console.log("");


    try {

      await webpush.sendNotification(

        client.subscription,

        JSON.stringify(
          payload
        )

      );


      console.log(
        "📱 Push-уведомление отправлено"
      );


    } catch (error) {

      console.error(
        "❌ Ошибка отправки Push:",
        error.message
      );


      /*
        Если подписка действительно
        больше не существует —
        удаляем её.
      */

      if (
        error.statusCode === 404 ||
        error.statusCode === 410
      ) {

        subscriptions.delete(
          id
        );

        console.log(
          "🗑️ Недействительная подписка удалена"
        );

      }

    }


    /*
      После срабатывания
      устанавливаем НОВУЮ
      точку отсчёта.

      Например:

      Было 117000
      Стало 117100

      После сигнала новая
      точка = 117100.
    */

    client.lastPrice =
      price;

  }

}



/* =========================================
   WEBSOCKET ДЛЯ БРАУЗЕРА
========================================= */

const server =
  app.listen(
    PORT,
    () => {

      console.log(
        `🌐 Сайт: http://localhost:${PORT}`
      );

    }
  );


const wss =
  new WebSocketServer({

    server,

    path:
      "/ws"

  });



/* =========================================
   ОТПРАВКА ЦЕНЫ БРАУЗЕРАМ
========================================= */

function broadcast(
  data
) {

  const message =
    JSON.stringify(
      data
    );


  for (
    const client
    of wss.clients
  ) {

    if (
      client.readyState ===
      WebSocket.OPEN
    ) {

      client.send(
        message
      );

    }

  }

}



/* =========================================
   НОВЫЙ БРАУЗЕР
========================================= */

wss.on(
  "connection",
  socket => {

    console.log(
      "🌐 Браузер подключён"
    );


    socket.send(

      JSON.stringify({

        type:
          "connected"

      })

    );


    socket.on(
      "message",
      raw => {

        try {

          const data =
            JSON.parse(
              raw.toString()
            );


          if (
            data.type ===
            "subscribe"
          ) {

            connectToBinance(
              data.symbol
            );

          }


        } catch (error) {

          console.error(
            "❌ Ошибка WebSocket:",
            error
          );

        }

      }
    );

  }
);
console.log('test')


/* =========================================
   ЗАПУСК BTC
========================================= */

connectToBinance(
  "BTCUSDT"
);
fetch(
  "https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT"
)
  .then(response => response.text())
  .then(data => {
    console.log("🧪 Binance REST:", data);
  })
  .catch(error => {
    console.error(
      "❌ Binance REST ошибка:",
      error.message
    );
  });