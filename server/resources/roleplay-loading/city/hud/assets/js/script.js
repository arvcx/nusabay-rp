var notificationId = 0
var teamnotificationId
var announceid = 0
let RecentId = 0
let Recent = []
let Suggestions = []

$(document).ready(function() {
    SetDateTime()
    // WebKit can deliver the first native sample before jQuery runs ready.
    if (typeof lastPaint !== 'undefined') return
    $('.ammo-flex').hide()
    $('.container-speedo').hide()
    $('.container-helpnotify').hide()
})

window.addEventListener('message', function(event) {
    if (event.source !== window || !event.data) return
    const item = event.data

    if (item.action == "SetPlayerData") {
        SetPlayerData(item.data)
    } else if (item.action == "SetWeapon") {
        SetWeapon(item.state, item.data)
    } else if (item.action == "Speedo") {
        SetSpeedo(item.state, item.data)
    } else if (item.action == "SetVoiceRange") {
        SetVoiceRange(item.range)
    } else if (item.action == "SetPostal") {
        $(".location").text(item.postal)
    } else if (item.action == "HideHud") {
        if (item.state) {
            $("body").fadeOut()
        } else {
            $("body").fadeIn()
        }
    } else if (item.action == "SetOnline") {
        $(".player").text(item.online)
    } else if (item.action == "SetStatus") {
        SetStatus(item.status, item.type, item.hasVest)
    } else if (item.action == "Notification") {
        Notification(item.type, item.title, item.message, item.timeout)
    } else if (item.action == "TeamNotification") {
        TeamNotification(item.title, item.message, item.name, item.timeout)
    } else if (item.action == "Announcement") {
        Announcement(item.type, item.title, item.message, item.timeout)
    } else if (item.action == "HelpNotification") {
        HelpNotification(item.state, item.key, item.message)
    }else if (item.action == "SetIsTalking") {
        if(item.state) {
            $('.mic-icn').removeClass('mic-muted')
            $('.mic-icn').addClass('mic-active')
        }else {
            $('.mic-icn').addClass('mic-muted')
            $('.mic-icn').removeClass('mic-active')
        }
    }
})

const hudAmount = new Intl.NumberFormat('id-ID', {maximumFractionDigits:0})
function SetPlayerData(data) {
    // A valid zero is different from an account waiting for its first server pulse.
    const money = value => Number.isFinite(value) ? hudAmount.format(value) : '—'
    $(".bargeld-amount").text(money(data.money))
    $(".bank-amount").text(money(data.bank))
    $(".id").text(data.source ?? '—')
    $(".job").text(data.fraction.name)
}

function SetStatus(status, type, hasVest) {
    if (!['health','armor','hunger','thirst','stamina'].includes(type)) return
    const meter = '#meter-' + type
    const value = Number.isFinite(status) ? Math.max(0, Math.min(100, status)) : null
    const node = $(meter)
    if (type === 'armor') node.attr('hidden', hasVest === true && value > 0 ? null : 'hidden')
    node.attr('aria-valuenow', value)
    node.attr('aria-valuetext', value === null ? 'Menunggu data' : Math.round(value) + '%')
    node.attr('data-low', value !== null && value < (type === 'stamina' ? 20 : 25) ? '' : null)
    $(meter+' .arc').css('stroke-dashoffset', String(100 - (value ?? 0)))
}

function SetVoiceRange(range) {
    if (![1,2,3,4].includes(Number(range))) return
    for (let i=1; i<=3; ++i)
        $('.voirce-range'+i).toggleClass('voice-range-active', i<=range)
}

let speedoVisible, speedoFlags, speedDigits, speedBars
function SetSpeedo(state, data) {
    if (window.FiveIndCustomSpeedo && typeof window.FiveIndCustomSpeedo.update === 'function') {
        if (window.FiveIndCustomSpeedo.update(!!state, data || {})) {
            $('.container-speedo').hide();
            return;
        }
    }
    if (state) {
        SetFuel(data.fuel)
        SetSpeed(data.speed, data.maxspeed)
        const flags = (data.key?1:0) | (data.damage?2:0) | (data.engine?4:0) | (data.lights?8:0)
        if (!speedoVisible || flags!==speedoFlags) {
            $('.dot-door').toggleClass('dot-door-active', !data.key)
            $('.dot-damage').toggleClass('dot-damage-active', !data.damage)
            $('.dot-engine').toggleClass('dot-engine-active', !!data.engine)
            $('.dot-lights').toggleClass('dot-lights-active', !!data.lights)
            speedoFlags=flags
        }
        speedoVisible=true
        $('.container-speedo').show()
    } else {
        SetFuel(null)
        $('.container-speedo').hide()
        if (speedoVisible===false) return
        speedoVisible=false
        SetSpeed('000',1)
        for (const icon of ['door','damage','engine','lights'])
            $('.dot-'+icon).removeClass('dot-'+icon+'-active')
    }
}

function SetSpeed(speed, maxspeed) {
    const digits = String(speed ?? '000')
    if (digits !== speedDigits) {
        $('.first-letter-speed').text(digits.charAt(0))
        $('.second-letter-speed').text(digits.charAt(1))
        $('.third-letter-speed').text(digits.charAt(2))
        speedDigits = digits
    }
    // A new digit often represents the same 5% segment. Only paint bars
    // when the segment changes, including resets to an unknown speed.
    const count = maxspeed>0 && Number.isFinite(Number(speed)) ?
        Math.max(0, Math.min(20, Math.ceil(speed / maxspeed * 20))) : 0
    if (count === speedBars) return
    const normal = $('.speed-progress'), high = $('.speed-progress-last')
    const paint = (bars,active) => {
        bars.slice(0,active).removeClass('speedo-progress-inactive').addClass('speedo-progress-active')
        bars.slice(active).removeClass('speedo-progress-active').addClass('speedo-progress-inactive')
    }
    paint(normal, Math.min(count,normal.length))
    paint(high, Math.max(0,count-normal.length))
    speedBars = count
}

// The iOS bridge sends only the current vehicle's verified tank. A missing
// sample means "unknown", never an empty tank. Legacy speedos send % only.
let lastTank
function SetFuel(fuel) {
    const percentOnly = Number.isFinite(fuel)
    const capacity = percentOnly ? 100 : fuel?.capacity
    const amount = percentOnly ? fuel : fuel?.litres
    if (!Number.isFinite(capacity) || capacity <= 0 || !Number.isFinite(amount)) {
        if (lastTank === null) return
        lastTank = null
        $('.fuel-flex').prop('hidden',true).removeClass('fuel-low fuel-electric')
        $('.fuel-percent,.fuel-liters').text('')
        $('.fuel-progress').removeAttr('aria-valuenow aria-valuetext')
        $('.fuel-progress-progress').css('transform','scaleX(0)')
        return
    }
    const level = Math.min(capacity,Math.max(0,amount))
    const electric = fuel.electric === true
    if (lastTank && lastTank.level === level && lastTank.capacity === capacity &&
        lastTank.electric === electric && lastTank.percentOnly === percentOnly) return
    lastTank = {level,capacity,electric,percentOnly}
    const ratio = level / capacity
    const percent = Math.round(ratio*100)
    const value = ratio > 0 && percent === 0 ? '<1%' : percent+'%'
    const unit = electric ? ' kWh' : ' L'
    const quantity = percentOnly ? '' : (level > 0 && level < .05 ? '<0,1' : level.toFixed(1).replace('.',',')) + unit
    $('.fuel-flex').prop('hidden',false).toggleClass('fuel-electric',electric).toggleClass('fuel-low',ratio<=.15)
    $('.fuel-percent').text(value)
    $('.fuel-liters').text(quantity)
    $('.fuel-progress').attr('aria-label',electric ? 'Baterai' : 'Bensin')
        .attr('aria-valuenow',percent).attr('aria-valuetext',[value,quantity].filter(Boolean).join(', '))
    $('.fuel-progress-progress').css('transform','scaleX('+ratio+')')
}

function SetWeapon(state, data) {
    if (state) {
        $('.ammo-amount').text(data.ammo.ammo)
        $('.max-ammo').text(data.ammo.clip)
        $('.weapon-name').text(data.name)
        $(".ammo-flex").fadeIn()
    } else {
        $(".ammo-flex").fadeOut()
    }
}

function HelpNotification(state, key, message) {
    if (state) {
        $(".container-helpnotify").empty();
        $(".container-helpnotify").append(`
        <div class="helpnotify-items-top">
            <svg class=helpnotify-bg1 fill=none viewBox="0 0 50 50"xmlns=http://www.w3.org/2000/svg><rect height=48.5 rx=24.25 stroke=url(#paint0_radial_128_175) stroke-width=1.5 width=48.5 x=0.75 y=0.75 /><defs><radialGradient cx=0 cy=0 gradientTransform="translate(25 25) rotate(58.5125) scale(60.137 21.2437)"gradientUnits=userSpaceOnUse id=paint0_radial_128_175 r=1><stop stop-color=var(--main-clr) /><stop stop-color=var(--main-clr) offset=1 stop-opacity=0 /></radialGradient></defs></svg>
            <div class="container-helpnotify-letter">
                <p class="letter">${key}</p>
            </div>
        </div>
        <p class="helpnotify-txt">${message}</p>
        `)
        $(".container-helpnotify").stop(true,true).fadeIn(100);
    } else {
        $(".container-helpnotify").stop(true,true).fadeOut(100);
    }
}

function Announcement(type, title, message, timeout) {
    const serial = ++announceid;
    if(type == "normal"){
        $(".container-announces").prepend(`
            <div class="box-announce" id="announce-${serial}">
                <p class="header-announce1">${title}</p>
                <p class="header-announce2">${title}</p>
                <p class="announce-txt">${message}</p>
            </div>
        `);
    }else {
        $(".container-announces").prepend(`
        <div class="box-announce" id="announce-${serial}">
            <p id="header-announce1-job" class="header-announce1">${title}</p>
            <p id="header-announce2-job" class="header-announce2">${title}</p>
            <p id="announce-txt-job" class="announce-txt">${message}</p>
        </div>
        `);
    }


    setTimeout(() => {
        setTimeout(() => {
            $(`#announce-${serial}`).fadeOut()
        }, 150);
        setTimeout(() => {
            $(`#announce-${serial}`).remove()
        }, 600);
    }, timeout);
}


function Notification(type, title, message, timeout, session=false) {
    const types = {
        ["error"]: {
            ["icon"]: `./assets/img/error.svg`,
        },

        ["info"]: {
            ["icon"]: `./assets/img/info.svg`,
        },

        ["success"]: {
            ["icon"]: `./assets/img/success.svg`,
        },

        ["warning"]: {
            ["icon"]: `./assets/img/warning.svg`,
        },
    }

    $(".container-notifies").prepend(`
    <div class="box-notify${session ? ' session-notice' : ''}" id="notification-${notificationId}">
        <div class="notify-content">
            <div class="notify-icn-box">
                <img class="notify-icn" src="${types[type]["icon"]}">
            </div>
            <div class="notify-txt-flex">
                <p class="notify-header">${title}</p>
                <p class="notify-txt">${message}</p>
            </div>
        </div>
        <div class="notify-progressbar">
            <div class="notify-progressbar-progress"></div>
        </div>
    </div>
    `);

    var element = $(`#notification-${notificationId}`);
    var progress = element.find(`.notify-progressbar-progress`);
    // Let WebKit composite the bar. Avoid a 100 Hz JavaScript timer per notice.
    progress.css("animation", "notifyprogress " + timeout + "ms linear forwards");
    setTimeout(() => element.remove(), timeout + 150);
    notificationId++;
}

function TeamNotification(title, message, name, timeout) {
    $(".container-teamchat-notifies").prepend(`
    <div class="box-team-notify" id="teamnotification-${teamnotificationId}">
        <div class="team-notify-content">
            <div class="team-txt-flex">
                <div class="team-header-flex">
                    <span class="team-header">${title}</span>
                    <span class="team-header-id-txt">ID:</span>
                    <span class="team-header-id">${name}</span>
                </div>
                <p class="team-txt">${message}</p>
            </div>
            <div class="box-team-icn">
                <img src="./assets/img/team.svg">
            </div>
        </div>
        <div class="team-progressbar">
            <div class="team-progressbar-progress"></div>
        </div>
    </div>
    `);
    var element = $(`#teamnotification-${teamnotificationId}`);
    var progress = element.find(`.team-progressbar-progress`);
    var onstart = Date.now();

    var interval = setInterval(function() {
        var onend = Date.now() - onstart;
        var percentage = onend / timeout * 100;

        if (percentage >= 100) {
            clearInterval(interval);
			setTimeout(() => {
                element.fadeOut()
			}, 150);

			setTimeout(() => {
				element.remove()
			}, 600);
        } else {
            progress.css("width", `${percentage}%`);
        }
    }, 10);

    teamnotificationId++;
}

function SetDateTime() {
    const today = new Date();
    let ds = today.getDate() + "." + (today.getMonth() + 1) + "." + today.getFullYear()
    let h = today.getHours();
    let m = today.getMinutes();

    if (m < 10) { m = "0" + m } else { m = m }

    $(".time").text(h + ":" + m)
    setTimeout(SetDateTime, 1000);
}

