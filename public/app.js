let socket = null;

let currentSymbol = "BTCUSDT";
let previousPrice = null;


/* =========================
   ELEMENTS
========================= */

const priceElement =
  document.getElementById("price");

const changeElement =
  document.getElementById("change");

const statusElement =
  document.getElementById("status");

const coinSelect =
  document.getElementById("coin");

const thresholdInput =
  document.getElementById("threshold");

const enableButton =
  document.getElementById("enable");

const disableButton =
  document.getElementById("disable");

const messageElement =
  document.getElementById("message");

const lastSignalElement =
  document.getElementById("lastSignal");


/* =========================
   WEBSOCKET
========================= */

function connect() {

  const protocol =
    location.protocol === "https:"
      ? "wss:"
      : "ws:";

  socket = new WebSocket(
    `${protocol}//${location.host}/ws`
  );


  socket.addEventListener(
    "open",
    () => {

      statusElement.textContent =
        "● Подключено";

      statusElement.className =
        "status connected";

      subscribe(currentSymbol);

    }
  );


  socket.addEventListener(
    "message",
    event => {

      try {

        const data =
          JSON.parse(event.data);


        if (
          data.type === "price" &&
          data.symbol === currentSymbol
        ) {

          updatePrice(data.price);

        }

      } catch (error) {

        console.error(
          "Ошибка сообщения:",
          error
        );

      }

    }
  );


  socket.addEventListener(
    "close",
    () => {

      statusElement.textContent =
        "● Отключено";

      statusElement.className =
        "status error";


      setTimeout(
        connect,
        3000
      );

    }
  );


  socket.addEventListener(
    "error",
    error => {

      console.error(
        "WebSocket error:",
        error
      );

    }
  );

}


function subscribe(symbol) {

  if (
    !socket ||
    socket.readyState !== WebSocket.OPEN
  ) {

    return;

  }


  socket.send(
    JSON.stringify({

      type:
        "subscribe",

      symbol

    })
  );

}


/* =========================
   ЦЕНА
========================= */

function updatePrice(price) {

  priceElement.textContent =
    formatPrice(price);


  if (
    previousPrice !== null
  ) {

    const difference =
      price - previousPrice;


    const sign =
      difference >= 0
        ? "+"
        : "";


    changeElement.textContent =
      `${sign}${formatNumber(difference)} USDT`;

  }


  previousPrice =
    price;

}


/* =========================
   ВЫБОР МОНЕТЫ
========================= */

coinSelect.addEventListener(
  "change",
  () => {

    currentSymbol =
      coinSelect.value;

    previousPrice =
      null;


    priceElement.textContent =
      "—";


    changeElement.textContent =
      "Ожидание данных...";


    subscribe(
      currentSymbol
    );

  }
);


/* =========================
   ВКЛЮЧЕНИЕ PUSH
========================= */

enableButton.addEventListener(
  "click",
  async () => {

    try {

      if (
        !("serviceWorker" in navigator)
      ) {

        showMessage(
          "Этот браузер не поддерживает Push.",
          true
        );

        return;

      }


      if (
        !("PushManager" in window)
      ) {

        showMessage(
          "Push-уведомления не поддерживаются.",
          true
        );

        return;

      }


      const threshold =
        Number(
          thresholdInput.value
        );


      if (
        !Number.isFinite(
          threshold
        ) ||
        threshold <= 0
      ) {

        showMessage(
          "Укажи положительный порог.",
          true
        );

        return;

      }


      showMessage(
        "Запрашиваю разрешение..."
      );


      /* =========================
         SERVICE WORKER
      ========================= */

      const registration =
        await navigator.serviceWorker.register(
          "/sw.js"
        );


      await navigator.serviceWorker.ready;


      /* =========================
         PERMISSION
      ========================= */

      const permission =
        await Notification.requestPermission();


      if (
        permission !== "granted"
      ) {

        showMessage(
          "Разрешение на уведомления не предоставлено.",
          true
        );

        return;

      }


      /* =========================
         VAPID
      ========================= */

      const response =
        await fetch(
          "/api/vapid-public-key"
        );


      if (!response.ok) {

        throw new Error(
          "Не удалось получить VAPID key"
        );

      }


      const data =
        await response.json();


      if (
        !data.publicKey
      ) {

        throw new Error(
          "Сервер не вернул VAPID key"
        );

      }


      /* =========================
         EXISTING SUBSCRIPTION
      ========================= */

      let subscription =
        await registration.pushManager.getSubscription();


      /*
        Если существует старая подписка,
        сначала удаляем её.

        Это особенно важно после
        смены VAPID-ключей.
      */

      if (
        subscription
      ) {

        const oldKey =
          subscription.options
            ?.applicationServerKey;


        /*
          Проще и надёжнее пересоздать
          подписку при включении.
        */

        try {

          await subscription.unsubscribe();

        } catch (error) {

          console.warn(
            "Старая подписка уже недействительна:",
            error
          );

        }

        subscription =
          null;

      }


      /* =========================
         NEW SUBSCRIPTION
      ========================= */

      subscription =
        await registration.pushManager.subscribe({

          userVisibleOnly:
            true,

          applicationServerKey:
            urlBase64ToUint8Array(
              data.publicKey
            )

        });


      /* =========================
         SEND TO SERVER
      ========================= */

      const saveResponse =
        await fetch(
          "/api/subscribe",
          {

            method:
              "POST",

            headers: {

              "Content-Type":
                "application/json"

            },

            body:
              JSON.stringify({

                subscription,

                symbol:
                  currentSymbol,

                threshold

              })

          }
        );


      if (
        !saveResponse.ok
      ) {

        const errorData =
          await saveResponse
            .json()
            .catch(
              () => ({})
            );


        throw new Error(
          errorData.error ||
          "Сервер не сохранил подписку"
        );

      }


      showMessage(
        `🔔 Уведомления включены для ${currentSymbol} при изменении на ${threshold} USDT`
      );


      enableButton.textContent =
        "✅ Уведомления включены";


    } catch (error) {

      console.error(
        "Push error:",
        error
      );


      showMessage(
        `Ошибка: ${error.message}`,
        true
      );

    }

  }
);


/* =========================
   ОТКЛЮЧЕНИЕ PUSH
========================= */

disableButton.addEventListener(
  "click",
  async () => {

    try {

      const registration =
        await navigator.serviceWorker.getRegistration(
          "/"
        );


      if (!registration) {

        showMessage(
          "Push-подписка не найдена."
        );

        return;

      }


      const subscription =
        await registration
          .pushManager
          .getSubscription();


      /*
        Сначала сообщаем серверу,
        какую подписку нужно удалить.
      */

      if (
        subscription
      ) {

        const endpoint =
          subscription.endpoint;


        try {

          await fetch(
            "/api/unsubscribe",
            {

              method:
                "POST",

              headers: {

                "Content-Type":
                  "application/json"

              },

              body:
                JSON.stringify({

                  endpoint

                })

            }
          );

        } catch (error) {

          console.error(
            "Ошибка удаления подписки с сервера:",
            error
          );

        }


        /*
          Теперь удаляем подписку
          из браузера.
        */

        try {

          await subscription.unsubscribe();

        } catch (error) {

          console.warn(
            "Подписка уже была удалена:",
            error
          );

        }

      }


      showMessage(
        "🔕 Уведомления полностью отключены."
      );


      enableButton.textContent =
        "🔔 Включить уведомления";


    } catch (error) {

      console.error(
        "Ошибка отключения:",
        error
      );


      showMessage(
        "Не удалось отключить уведомления.",
        true
      );

    }

  }
);


/* =========================
   BASE64 → UINT8ARRAY
========================= */

function urlBase64ToUint8Array(
  base64String
) {

  const padding =
    "=".repeat(
      (4 -
        base64String.length % 4) %
        4
    );


  const base64 =
    (
      base64String +
      padding
    )
      .replace(
        /-/g,
        "+"
      )
      .replace(
        /_/g,
        "/"
      );


  const rawData =
    window.atob(
      base64
    );


  return Uint8Array.from(
    [...rawData].map(
      char =>
        char.charCodeAt(0)
    )
  );

}


/* =========================
   ФОРМАТИРОВАНИЕ
========================= */

function formatPrice(
  price
) {

  return price.toLocaleString(
    "en-US",
    {

      minimumFractionDigits:
        2,

      maximumFractionDigits:
        8

    }
  );

}


function formatNumber(
  number
) {

  return number.toLocaleString(
    "en-US",
    {

      minimumFractionDigits:
        3,

      maximumFractionDigits:
        8

    }
  );

}


/* =========================
   СООБЩЕНИЯ
========================= */

function showMessage(
  text,
  error = false
) {

  messageElement.textContent =
    text;


  messageElement.className =
    "message";


  if (error) {

    messageElement.classList.add(
      "error"
    );

  }

}


/* =========================
   START
========================= */

connect();
