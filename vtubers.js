(() => {
  const bios = {
    baobao: {
      reading: "バオバオ",
      portraitAlt: "笑顔で両手のハートを作る寶寶",
      bio: "チャイ語娘の主役。おしゃべりが大好きで、初めて会った人ともすぐに仲良しに。",
      favorites: "小籠包と台湾ミルクティー",
      talent: "友だちのモノマネ",
    },
    huahua: {
      reading: "ホアホア",
      portraitAlt: "白い花を髪に飾って手を振る花花",
      bio: "花屋を見つけると、つい寄り道してしまうのんびり屋。友だちの誕生日には花束を贈る。",
      favorites: "白い椿とジャスミン茶",
      talent: "小さな花束を作ること",
    },
    xiaoyin: {
      reading: "シャオイン",
      portraitAlt: "黄色いヘッドホンに手を添えて歌う小音",
      bio: "歌うことが大好き。黄色いヘッドホンをつけて、今日も新しい曲を探している。",
      favorites: "台湾ポップスとカラオケ",
      talent: "どんな曲にもハモれること",
    },
    caomei: {
      reading: "ツァオメイ",
      portraitAlt: "丸い眼鏡をかけていちごミルクを持つ草莓",
      bio: "いちごに目がない。休日はカフェを巡って、スイーツの絵日記をつけている。",
      favorites: "いちごミルクとタピオカ",
      talent: "お菓子のイラストを描くこと",
    },
    leijiang: {
      reading: "レイちゃん",
      portraitAlt: "稲妻の髪飾りをつけてウインクする雷醬",
      bio: "負けず嫌いなチャイ語娘のムードメーカー。ゲームで負けたときの口ぐせは「もう一回！」",
      favorites: "対戦ゲームとラムネ",
      talent: "早口言葉",
    },
  };
  // Use the same names, colors, and portraits as the shop. All partners remain free to select.
  const profiles = window.ChaiGoMissionProgress.BADGES
    .filter((badge) => badge.partnerId)
    .map((badge) => ({ ...bios[badge.partnerId], ...badge }));

  const storageKey = "chaigo.vtubers.partner";
  const stage = document.querySelector(".vtuber");
  const partners = document.getElementById("partners");
  const template = document.getElementById("partnerOption");
  const prev = document.getElementById("prevPartner");
  const next = document.getElementById("nextPartner");
  const dots = document.getElementById("partnerDots");
  const portrait = document.getElementById("partnerPortrait");
  const badgeLink = document.getElementById("partnerBadge");
  const badgeIcon = badgeLink.querySelector(".partner-icon");
  let active = 0;

  const options = profiles.map((profile, index) => {
    const card = template.content.firstElementChild.cloneNode(true);
    const input = card.querySelector("input");
    input.value = profile.partnerId;
    input.id = `partner-${profile.partnerId}`;
    input.setAttribute("aria-label", `${profile.name}（${profile.reading}）`);
    card.querySelector("img").src = profile.image;
    card.querySelector("[lang]").textContent = profile.name;
    card.style.setProperty("--card-color", profile.color);
    input.addEventListener("change", () => {
      showPartner(index);
      try {
        localStorage.setItem(storageKey, profile.partnerId);
      } catch {
        // Keep the selection for this page only.
      }
    });
    partners.append(card);

    const dot = document.createElement("label");
    dot.htmlFor = input.id;
    dot.title = profile.name;
    dots.append(dot);
    return input;
  });

  function showPartner(index) {
    active = index;
    const profile = profiles[index];
    options[index].checked = true;
    // Center the selected card wherever there is a neighbor on each side.
    const first = Math.max(0, Math.min(index - 1, profiles.length - 3));
    partners.style.setProperty("--offset", -first);
    Array.from(dots.children).forEach((dot, i) => dot.classList.toggle("is-active", i === index));
    stage.style.setProperty("--stage", profile.color);
    portrait.src = profile.image;
    portrait.alt = profile.portraitAlt;
    badgeLink.href = `./missions.html#badge-${profile.id}`;
    badgeIcon.style.backgroundImage = `url("${profile.image}")`;
    document.getElementById("partnerBadgeTitle").textContent = `${profile.title}を見る`;
    document.getElementById("partnerName").textContent = profile.name;
    document.getElementById("partnerReading").textContent = profile.reading;
    document.getElementById("profileHeading").textContent = `${profile.reading}のプロフィール`;
    document.getElementById("profileBio").textContent = profile.bio;
    document.getElementById("profileFavorites").textContent = profile.favorites;
    document.getElementById("profileTalent").textContent = profile.talent;
  }

  let savedPartner;
  try {
    savedPartner = localStorage.getItem(storageKey);
  } catch {
    // The selector also works when browser storage is disabled.
  }
  showPartner(Math.max(0, profiles.findIndex((profile) => profile.partnerId === savedPartner)));

  if (profiles.length > 3) {
    prev.hidden = next.hidden = dots.hidden = false;
    const step = (direction) => options[(active + direction + options.length) % options.length].click();
    prev.addEventListener("click", () => step(-1));
    next.addEventListener("click", () => step(1));

    let start;
    partners.addEventListener("touchstart", (event) => {
      start = event.touches.length === 1 ? event.touches[0] : null;
    }, { passive: true });
    partners.addEventListener("touchend", (event) => {
      if (!start) return;
      const dx = event.changedTouches[0].clientX - start.clientX;
      const dy = event.changedTouches[0].clientY - start.clientY;
      if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(dy)) {
        event.preventDefault();
        step(dx < 0 ? 1 : -1);
      }
    });
  }
})();
