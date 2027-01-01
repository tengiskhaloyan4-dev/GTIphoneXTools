"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {ActionRowBuilder,AttachmentBuilder,ButtonBuilder,ButtonStyle,ChannelType,EmbedBuilder,SlashCommandBuilder,StringSelectMenuBuilder,RoleSelectMenuBuilder,ChannelSelectMenuBuilder,ModalBuilder,TextInputBuilder,TextInputStyle}=require("discord.js");
const root=path.join(process.env.BOT_DATA_DIR||path.join(__dirname,"data"),"role-panel"),mediaDir=path.join(root,"media"),cfgFile=path.join(root,"config.json"),dbFile=path.join(root,"applications.json");
const ownerId=process.env.BOT_OWNER_ID||"1424314972795830282",maxBytes=8388608;
fs.mkdirSync(mediaDir,{recursive:true});
const read=(p,d)=>{try{return JSON.parse(fs.readFileSync(p,"utf8"))}catch{return d}},write=(p,v)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p+".tmp",JSON.stringify(v,null,2),{mode:0o600});fs.renameSync(p+".tmp",p)};
const base={guildId:null,panelChannelId:null,panelMessageId:null,applicationsChannelId:null,historyChannelId:null,adminRoleId:null,eventRoleId:null,reviewerRoleIds:[],notificationRoleIds:[],screenshotMinutes:15,reviewHours:24,media:{panel:null,screenshot:null,application:null},color:0xD4AF37};
let cfg={...base,...read(cfgFile,{}),media:{...base.media,...(read(cfgFile,{}).media||{})}},db=read(dbFile,{});const busy=new Set(),pendingMedia=new Set();
const saveCfg=()=>write(cfgFile,cfg),saveDb=()=>write(dbFile,db),isOwner=id=>id===ownerId,screenTTL=()=>Math.max(1,Number(cfg.screenshotMinutes)||15)*60000,reviewTTL=()=>Math.max(1,Number(cfg.reviewHours)||24)*3600000;
function canReview(i){if(isOwner(i.user.id))return true;const r=i.member?.roles;return Array.isArray(r)?cfg.reviewerRoleIds.some(x=>r.includes(x)):cfg.reviewerRoleIds.some(x=>r?.cache?.has(x));}
function isImage(a){return /image\/(png|jpeg|webp|gif)/i.test(a.contentType||"")||/\.(png|jpe?g|webp|gif)$/i.test(a.name||"");}
async function store(a,dir){if(!isImage(a)||a.size>maxBytes)throw Error("Только PNG, JPG, WEBP или GIF до 8 МБ.");const r=await fetch(a.url);if(!r.ok)throw Error("Не удалось скачать файл.");const b=Buffer.from(await r.arrayBuffer());if(!b.length||b.length>maxBytes)throw Error("Недопустимый размер файла.");const p=path.join(dir,crypto.randomUUID()+(path.extname(a.name)||".png"));fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(p,b,{flag:"wx",mode:0o600});return p;}
const attach=(p,n)=>p&&fs.existsSync(p)?new AttachmentBuilder(p,{name:n||path.basename(p)}):null;
function addImage(e,p,n){const f=attach(p,n);if(f)e.setImage("attachment://"+f.name);return f;}
function panel(){
const description=[
"🎭 **Добро пожаловать в официальный канал выдачи ролей сервера GTIphoneXTools | OFFICIAL!**",
"",
"Этот канал создан для того, чтобы каждый участник мог получить соответствующую роль и стать частью жизни нашего сообщества. Роли помогают определить ваше участие на сервере, открывают доступ к нужным разделам и позволяют получать актуальную информацию.",
"",
"Выберите подходящую для себя категорию в меню ниже:",
"",
"👮 **АДМИНИСТРАТОР**",
"Администрация — команда, которая помогает поддерживать порядок на сервере, отвечает на обращения участников и следит за соблюдением правил. Если вы хотите присоединиться к команде, выберите пункт «Получить роль администратора» и пройдите процедуру подачи заявления.",
"Для подтверждения вашей игровой личности потребуется актуальный скриншот статистики игрового персонажа. После получения доказательства заявка будет направлена руководству сервера на рассмотрение. Роль администратора выдаётся только после одобрения заявления.",
"",
"🎉 **УЧАСТНИК МЕРОПРИЯТИЙ**",
"Участники мероприятий — пользователи, которые хотят принимать участие в событиях и активностях сообщества GTIphoneXTools. Выберите пункт «Получить роль участника мероприятий», и бот автоматически выдаст вам соответствующую роль, если она настроена на сервере.",
"",
"📋 **КАК ПОЛУЧИТЬ СВОЮ РОЛЬ**",
"**1.** Откройте список категорий под этим сообщением.",
"**2.** Выберите нужный пункт: администратора или участника мероприятий.",
"**3.** Если вы выбрали администратора, бот сначала отправит вам личное сообщение с запросом доказательства. Проверьте, что ваши настройки конфиденциальности позволяют получать личные сообщения от участников сервера.",
"**4.** Отправьте скриншот статистики игрового персонажа именно ответом на сообщение-запрос бота. Обычное сообщение с вложением не считается правильной подачей доказательства.",
"**5.** После успешного получения скриншота бот уведомит вас, что заявление принято, и передаст его руководству. Ожидайте решения в личных сообщениях.",
"**6.** После одобрения заявления бот выдаст настроенную роль администратора и сообщит вам результат. В случае отказа вы получите личное сообщение с причиной, указанной проверяющим.",
"Роль участника мероприятий выдаётся автоматически сразу после выбора соответствующего пункта.",
"",
"⏱️ **ВАЖНО: ВРЕМЯ ОТПРАВКИ СКРИНШОТА**",
"После получения запроса у вас есть **15 минут** на отправку скриншота ответом на сообщение бота. Если доказательство не поступит вовремя, заявка будет автоматически отменена. После этого вы сможете начать подачу заново.",
"",
"❗ **УСЛОВИЯ ПОДАЧИ ЗАЯВКИ**",
"• От одного участника допускается только **одна активная заявка** на роль администратора.",
"• Пока ваша заявка находится на рассмотрении, повторно отправить её нельзя.",
"• Для подачи заявления администратора необходим скриншот статистики именно вашего игрового персонажа.",
"• Скриншот необходимо прикрепить **ответом на исходное сообщение бота**. Если отправить его обычным сообщением, бот не сможет засчитать доказательство.",
"• Не отправляйте чужие, поддельные или изменённые скриншоты.",
"• Отправка доказательства ещё не означает автоматическое получение роли. Окончательное решение принимает уполномоченное руководство сервера.",
"• Если бот не может написать вам в личные сообщения, проверьте настройки конфиденциальности и возможность получать сообщения от участников сервера.",
"",
"🔧 **УПРАВЛЕНИЕ СВОЕЙ РОЛЬЮ И ЗАЯВКОЙ**",
"• Чтобы снять доступную для снятия роль, нажмите кнопку **«Снять роль»** под панелью и следуйте ответу бота.",
"• Чтобы отменить свою активную заявку администратора, нажмите **«Отменить заявку»**. После отмены вы сможете подать новую заявку, если соблюдены условия.",
"",
"Спасибо за интерес к GTIphoneXTools | OFFICIAL! Пожалуйста, внимательно прочитайте правила выше и выбирайте только ту категорию, которая вам действительно нужна."
].join("\n");
const e=new EmbedBuilder().setColor(cfg.color).setTitle("🎭 ОФИЦИАЛЬНАЯ СИСТЕМА ВЫДАЧИ РОЛЕЙ").setDescription(description).setFooter({text:"GTIphoneXTools | OFFICIAL • Выдача ролей"});
const f=addImage(e,cfg.media.panel,"role-selection-banner"+(path.extname(cfg.media.panel||"")||".jpeg"));
return{embeds:[e],files:f?[f]:[],components:[
new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId("rp:choose").setPlaceholder("Выберите категорию...")
.addOptions(
{label:"Получить роль администратора",value:"admin",description:"Подать заявление и подтвердить статистику персонажа",emoji:"👮"},
{label:"Получить роль участника мероприятий",value:"event",description:"Автоматически получить роль участника мероприятий",emoji:"🎉"}
)),
new ActionRowBuilder().addComponents(
new ButtonBuilder().setCustomId("rp:remove").setLabel("Снять роль").setEmoji("👤").setStyle(ButtonStyle.Secondary),
new ButtonBuilder().setCustomId("rp:cancel").setLabel("Отменить заявку").setEmoji("✖️").setStyle(ButtonStyle.Danger)
)
]};
}
function request(){const lines=[
"📸 Пожалуйста, отправьте **скриншот статистики вашего персонажа** **__ОТВЕТОМ__** на это сообщение в течение **"+cfg.screenshotMinutes+" минут** для создания заявки на роль **Администратора** на сервере **GTIphoneXTools | OFFICIAL**.",
"",
"❗️**ИНСТРУКЦИЯ ПО ПРИКРЕПЛЕНИЮ ДОКАЗАТЕЛЬСТВА:**",
"",
"🖥️ **На ПК:**",
"1. Нажмите правой кнопкой мыши на это сообщение.",
"2. Выберите пункт «Ответить».",
"3. Нажмите кнопку **«+»** рядом с полем ввода сообщения.",
"4. Выберите скриншот статистики вашего игрового персонажа и отправьте его ответом на это сообщение.",
"",
"📱 **На телефоне:**",
"1. Нажмите и удерживайте пальцем это сообщение.",
"2. В появившемся меню выберите **«Ответить»**.",
"3. Нажмите кнопку **«+»** для прикрепления файла.",
"4. Выберите скриншот статистики персонажа и отправьте его ответом на это сообщение.",
"",
"⚠️ **ОБРАТИТЕ ВНИМАНИЕ:**",
"Скриншот необходимо отправить именно ответом на это сообщение-запрос. Если отправить изображение отдельным сообщением или ответить не на тот запрос, бот не сможет принять доказательство.",
"",
"⏰ На отправку доказательства отводится **"+cfg.screenshotMinutes+" минут** с момента получения этого сообщения.",
"",
"❌ **Если скриншот не поступит в установленное время или будет отправлен неправильно, подача заявки будет отменена.** После отмены вы сможете начать процедуру заново через канал выдачи ролей."
];const e=new EmbedBuilder().setColor(cfg.color).setTitle("🛂 ТРЕБУЕТСЯ ДОКАЗАТЕЛЬСТВО").setDescription(lines.join("\n")).setFooter({text:"GTIphoneXTools | OFFICIAL • Подтверждение заявки"});return{embeds:[e]};}
function card(a,status){const labels={pending:"Ожидает рассмотрения",approved:"Одобрена",rejected:"Отклонена",cancelled:"Отменена пользователем",overdue:"Срок рассмотрения истёк"};const e=new EmbedBuilder().setColor(status==="approved"?0x2ECC71:status==="rejected"||status==="cancelled"?0xE74C3C:0xF1C40F).setTitle("📨 НОВОЕ ЗАЯВЛЕНИЕ НА РОЛЬ АДМИНИСТРАТОРА").setDescription([
"👤 **Заявитель:** <@"+a.userId+">",
"🆔 **Discord ID:** "+a.userId,
"📌 **Текущий статус:** "+(labels[status]||status),
"📅 **Дата и время подачи:** <t:"+Math.floor(Date.parse(a.createdAt)/1000)+":F>",
"",
"📋 **Что необходимо проверить:**",
"• Убедиться, что на скриншоте отображается статистика игрового персонажа заявителя.",
"• Проверить, что приложенное изображение относится к заявителю и позволяет рассмотреть необходимые данные.",
"• После проверки принять решение с помощью кнопок ниже.",
"",
"⚖️ **Результат рассмотрения:**",
"При одобрении бот выдаст настроенную роль администратора. При отказе проверяющий обязан указать причину, которая будет отправлена заявителю в личные сообщения."
].join("\n")).setFooter({text:"GTIphoneXTools | OFFICIAL • Заявка "+a.id});if(a.overdue)e.addFields({name:"⏳ Срок рассмотрения",value:"Истёк установленный срок ("+cfg.reviewHours+" ч.). Заявка остаётся активной и ожидает решения."});if(a.reviewedBy)e.addFields({name:"👮 Проверил",value:"<@"+a.reviewedBy+">",inline:true});if(a.reviewedAt)e.addFields({name:"🕒 Время решения",value:"<t:"+Math.floor(Date.parse(a.reviewedAt)/1000)+":F>",inline:true});if(a.grantedRoleName)e.addFields({name:"✅ Выданная роль",value:a.grantedRoleName});if(a.rejectionReason)e.addFields({name:"❌ Причина отказа",value:a.rejectionReason.slice(0,1024)});if(a.image)e.addFields({name:"📎 Доказательство",value:"Скриншот статистики приложен к сообщению."});return e;}
const buttons=id=>new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rp:yes:"+id).setLabel("Одобрить").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("rp:no:"+id).setLabel("Отказать").setStyle(ButtonStyle.Danger));
const dmDeleteRow=id=>new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("dm:delete:"+id).setLabel("🗑️").setStyle(ButtonStyle.Danger));
const replyDM=(message,payload)=>{const p=typeof payload==="string"?{content:payload}:payload;return message.reply({...p,components:[...(p.components||[]),dmDeleteRow(message.author.id)]});};
async function notify(c,id,title,body){const u=await c.users.fetch(id).catch(()=>null);if(u)await u.send({embeds:[new EmbedBuilder().setColor(cfg.color).setTitle(title).setDescription(body)],components:[dmDeleteRow(id)]}).catch(()=>{});}
async function cleanupApplicationDM(c,a){
  try{
    const ch=await c.channels.fetch(a.dmChannelId).catch(()=>null);
    if(!ch?.isDMBased())return 0;
    const batch=await ch.messages.fetch({limit:100}).catch(()=>null);
    if(!batch)return 0;
    const botId=c.user.id;
    const ownMessages=[...batch.values()].filter(m=>{if(m.author?.id!==botId)return false;const text=[m.content||"",...m.embeds.flatMap(e=>[e.title||"",e.description||""])].join("\\n");return /заявлен|скриншот|доказательств|администратор|подач[аи]|время истекло|ошибка подачи/i.test(text);});
    let deleted=0;
    for(const message of ownMessages){if(await message.delete().then(()=>true).catch(()=>false))deleted++;}
    return deleted;
  }catch(error){console.error("Could not clean role application DM:",error);return 0;}
}
async function log(c,a,s){const ch=cfg.historyChannelId&&await c.channels.fetch(cfg.historyChannelId).catch(()=>null);if(ch?.isTextBased()){const e=card(a,s),f=attach(a.image,"history-"+a.id+(path.extname(a.image||"")||".png"));if(f)e.setImage("attachment://"+f.name);await ch.send({embeds:[e],files:f?[f]:[],allowedMentions:{parse:[]}}).catch(()=>{});}}
async function expire(c,a){if(a?.status!=="awaiting")return;a.status="cancelled";a.cancelledAt=new Date().toISOString();saveDb();await notify(c,a.userId,"⏰ ВРЕМЯ ОТПРАВКИ ИСТЕКЛО",[
"⚠️ Время, отведённое на загрузку скриншота с доказательством, истекло. Мы не получили корректный скриншот статистики вашего игрового персонажа в установленный срок.",
"",
"❌ **Ваша заявка на роль Администратора отменена.** Роль не была выдана.",
"",
"🔄 **ЧТОБЫ ПОДАТЬ НОВУЮ ЗАЯВКУ:**",
"__• Вернитесь в канал выдачи ролей на сервере GTIphoneXTools | OFFICIAL.__",
"__• Выберите в меню пункт «Получить роль администратора».__",
"__• Дождитесь нового сообщения-запроса от бота.__",
"__• Отправьте скриншот статистики ответом на это сообщение в течение "+cfg.screenshotMinutes+" минут.__",
"",
"💡 **Важно:** прикрепляйте изображение именно через функцию «Ответить» на сообщение бота. Если отправить файл обычным сообщением, доказательство не будет принято.",
"",
"После правильной отправки скриншота ваша новая заявка будет создана и передана руководству на рассмотрение."
].join("\n"));await log(c,a,"Отменена: не получен скриншот за отведённое время");}
async function overdue(c,a){if(a?.status!=="pending"||a.overdue)return;a.overdue=true;saveDb();const ids=[...new Set([...(cfg.reviewerRoleIds||[]),...(cfg.notificationRoleIds||[])])],ch=await c.channels.fetch(cfg.applicationsChannelId).catch(()=>null);if(ch?.isTextBased()){await ch.send({content:"🔔 **ТРЕБУЕТСЯ ВНИМАНИЕ РУКОВОДСТВА**\n\nСрок рассмотрения заявления истёк. Заявка участника <@"+a.userId+"> всё ещё активна и ожидает решения. Пожалуйста, проверьте приложенный скриншот и рассмотрите заявление.\n\n<@"+ownerId+"> "+ids.map(x=>"<@&"+x+">").join(" "),embeds:[card(a,"overdue")],allowedMentions:{users:[ownerId],roles:ids}}).catch(()=>{});const m=await ch.messages.fetch(a.messageId).catch(()=>null);if(m)await m.edit({embeds:[card(a,"pending")],components:[buttons(a.id)]}).catch(()=>{});}await notify(c,a.userId,"⏳ ВАШЕ ЗАЯВЛЕНИЕ ВСЁ ЕЩЁ РАССМАТРИВАЕТСЯ",[
"Здравствуйте! Сообщаем, что установленный срок рассмотрения вашей заявки на роль **Администратора** ("+cfg.reviewHours+" часов) истёк.",
"",
"⌛ Это уведомление **не означает отказ** и не отменяет вашу заявку. Она остаётся активной и продолжает ожидать решения руководства сервера **GTIphoneXTools | OFFICIAL**.",
"",
"🔔 Руководство дополнительно уведомлено о заявлении. Пожалуйста, ожидайте отдельного сообщения от бота с итоговым решением.",
"",
"Спасибо за терпение и понимание!"
].join("\n"));await log(c,a,"Срок рассмотрения истёк; заявка остаётся активной");}
async function checkDeadlines(c){for(const a of Object.values(db)){if(a.status==="awaiting"&&Date.parse(a.expiresAt)<=Date.now())await expire(c,a);if(a.status==="pending"&&!a.overdue&&Date.parse(a.dueAt)<=Date.now())await overdue(c,a);}}
async function begin(i,c){if(!cfg.adminRoleId||!cfg.applicationsChannelId||!cfg.historyChannelId){await i.reply({content:"⚙️ **СИСТЕМА ВЫДАЧИ РОЛЕЙ ЕЩЁ НЕ НАСТРОЕНА**\n\nВ данный момент не все необходимые роли и каналы назначены. Пожалуйста, сообщите администрации сервера GTIphoneXTools | OFFICIAL, чтобы OWNER завершил настройку панели. После настройки вы сможете вернуться сюда и подать заявление.",ephemeral:true});return;}if(Object.values(db).some(a=>a.userId===i.user.id&&a.status==="approved")){await i.reply({content:"👮 **У ВАС УЖЕ ЕСТЬ РОЛЬ АДМИНИСТРАТОРА**\n\nВ системе уже имеется одобренное заявление, и вам была выдана роль администратора. Повторно подавать заявление на ту же роль не требуется. Если у вас возникла проблема с доступом или отображением роли, обратитесь к руководству сервера GTIphoneXTools | OFFICIAL.",ephemeral:true});return;}if(Object.values(db).some(a=>a.userId===i.user.id&&["awaiting","pending"].includes(a.status))){await i.reply({content:"📨 **У ВАС УЖЕ ЕСТЬ АКТИВНАЯ ЗАЯВКА**\n\nВы уже начали процедуру получения роли администратора.\n\n• Если бот ожидает от вас скриншот, отправьте его ответом на сообщение-запрос в личных сообщениях.\n• Если скриншот уже отправлен, дождитесь решения руководства.\n• Если вы больше не хотите продолжать подачу, воспользуйтесь кнопкой «Отменить заявку» под панелью выдачи ролей.\n\nОдновременно иметь несколько активных заявок на роль администратора нельзя.",ephemeral:true});return;}await i.reply({content:"📲 **ПОДТВЕРЖДЕНИЕ ИГРОВОЙ ЛИЧНОСТИ**\n\nДля подтверждения нахождения в должности администратора необходимо загрузить **скриншот статистики вашего игрового персонажа** в личные сообщения бота (<@"+c.user.id+">).\n\n🔐 **Перед продолжением проверьте настройки конфиденциальности Discord:** бот должен иметь возможность отправить вам личное сообщение.\n\nПосле этого откройте личные сообщения от бота и внимательно следуйте инструкции по прикреплению скриншота. На отправку доказательства будет отведено 15 минут.",ephemeral:true});let m;try{m=await(await c.users.fetch(i.user.id)).send({...request(),components:[dmDeleteRow(i.user.id)]});}catch{await i.followUp({content:"❌ **НЕ УДАЛОСЬ ОТПРАВИТЬ ЛИЧНОЕ СООБЩЕНИЕ**\n\nБот не смог начать с вами переписку. Это может быть связано с настройками конфиденциальности Discord.\n\n**Что нужно сделать:**\n• Откройте настройки конфиденциальности сервера GTIphoneXTools | OFFICIAL.\n• Разрешите личные сообщения от участников сервера.\n• Убедитесь, что вы не заблокировали бота.\n• После изменения настроек вернитесь в канал выдачи ролей и выберите администратора ещё раз.\n\nБез получения скриншота статистики в личных сообщениях бот не сможет создать заявление.",ephemeral:true});return;}const id=crypto.randomUUID(),a=db[id]={id,userId:i.user.id,guildId:i.guildId,status:"awaiting",createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+screenTTL()).toISOString(),dmChannelId:m.channelId,dmMessageId:m.id};saveDb();setTimeout(()=>expire(c,db[id]).catch(console.error),screenTTL()+500).unref?.();}
async function intake(m,c){if(m.author?.bot||!m.channel?.isDMBased())return;const a=Object.values(db).find(x=>x.status==="awaiting"&&x.userId===m.author.id&&x.dmChannelId===m.channelId);if(!a)return;if(Date.now()>Date.parse(a.expiresAt)){await expire(c,a);return;}const originalUrl="https://discord.com/channels/@me/"+a.dmChannelId+"/"+a.dmMessageId;const repliedTo=m.reference?.messageId===a.dmMessageId;if(!repliedTo||!m.attachments?.size){if(m.attachments?.size||m.content?.trim()){await replyDM(m,[
"❌ **ОШИБКА ПОДАЧИ ЗАЯВКИ**",
"",
"🖼️ Пожалуйста, отправьте **скриншот статистики вашего персонажа** **__ответом__** на указанное сообщение-запрос от бота для сервера **GTIphoneXTools | OFFICIAL**.",
"",
"**🔗 ССЫЛКА НА СООБЩЕНИЕ, НА КОТОРОЕ НУЖНО ОТВЕТИТЬ:**",
originalUrl,
"",
"**💡 КАК ПРАВИЛЬНО ОТВЕТИТЬ НА СООБЩЕНИЕ-ЗАПРОС:**",
"",
"🖥️ **На ПК:**",
"• Откройте ссылку выше.",
"• Нажмите правой кнопкой мыши на сообщение бота с запросом скриншота.",
"• Выберите пункт **«Ответить»**.",
"• Нажмите **«+»**, прикрепите скриншот статистики и отправьте сообщение.",
"",
"📱 **На телефоне:**",
"• Откройте ссылку выше.",
"• Нажмите и удерживайте пальцем сообщение бота с запросом скриншота.",
"• В появившемся меню выберите **«Ответить»**.",
"• Нажмите **«+»**, выберите скриншот статистики и отправьте сообщение.",
"",
"⚠️ **ВАЖНО:** недостаточно просто отправить изображение в личные сообщения бота. Необходимо использовать функцию «Ответить» именно на исходное сообщение-запрос, чтобы бот мог связать доказательство с вашей заявкой.",
"",
"⏰ У вас всё ещё есть время до окончания установленного срока. Пожалуйста, отправьте скриншот правильным способом."
].join("\n")).catch(()=>{});}return;}const f=m.attachments.find(isImage);if(!f){await replyDM(m,[
"❌ **ОШИБКА ПОДАЧИ ЗАЯВКИ — НЕПОДДЕРЖИВАЕМЫЙ ФАЙЛ**",
"",
"Бот получил ваше сообщение как ответ на запрос, однако прикреплённый файл не распознан как изображение.",
"",
"📸 Пожалуйста, прикрепите именно скриншот статистики вашего игрового персонажа в одном из поддерживаемых форматов: **PNG, JPG, JPEG, WEBP или GIF**.",
"",
"🔗 **Ответить необходимо на исходное сообщение-запрос:**",
originalUrl,
"",
"**Как исправить:**",
"• Нажмите на ссылку выше.",
"• На ПК нажмите правой кнопкой мыши на сообщение бота; на телефоне нажмите и удерживайте его.",
"• Выберите **«Ответить»**.",
"• Прикрепите изображение статистики и отправьте ответ.",
"",
"Пожалуйста, не отправляйте файл отдельным сообщением. Заявка будет создана только после получения корректного изображения ответом на сообщение бота."
].join("\n")).catch(()=>{});return;}try{a.image=await store(f,root);a.status="pending";a.dueAt=new Date(Date.now()+reviewTTL()).toISOString();const ch=await c.channels.fetch(cfg.applicationsChannelId);const up=attach(a.image,"application"+path.extname(a.image)),brand=attach(cfg.media.application,"application-brand"+(path.extname(cfg.media.application||"")||".png")),e=card(a,"pending");if(up)e.setImage("attachment://"+up.name);if(brand)e.setThumbnail("attachment://"+brand.name);const pings=[...new Set([ownerId,...cfg.reviewerRoleIds])];const sent=await ch.send({content:[
"🔔 **ПОСТУПИЛО НОВОЕ ЗАЯВЛЕНИЕ НА РОЛЬ АДМИНИСТРАТОРА**",
"",
"В системе **GTIphoneXTools | OFFICIAL** получено новое заявление. Заявитель успешно отправил скриншот статистики игрового персонажа ответом на исходное сообщение бота.",
"",
"👤 **Заявитель:** <@"+a.userId+">",
"📅 **Поступило:** <t:"+Math.floor(Date.now()/1000)+":F>",
"📌 **Статус:** ожидает рассмотрения",
"",
"📋 **ДЕЙСТВИЯ ДЛЯ РУКОВОДСТВА:**",
"1. Откройте приложенный скриншот и внимательно проверьте статистику персонажа.",
"2. Убедитесь, что доказательство читаемое и относится к заявителю.",
"3. Нажмите **«Одобрить»**, если заявление соответствует требованиям, либо **«Отказать»** и обязательно укажите понятную причину отказа.",
"",
"После принятия решения бот автоматически обновит статус заявления, запишет результат в журнал и отправит заявителю личное сообщение."
].join("\n")+"\n\n"+pings.map(x=>x===ownerId?"<@"+x+">":"<@&"+x+">").join(" "),embeds:[e],files:[up,brand].filter(Boolean),components:[buttons(a.id)],allowedMentions:{users:[ownerId],roles:cfg.reviewerRoleIds}});a.messageId=sent.id;saveDb();await replyDM(m,{embeds:[new EmbedBuilder().setColor(0x2ECC71).setTitle("✅ ЗАЯВЛЕНИЕ УСПЕШНО СОЗДАНО").setDescription([
"Ваш скриншот статистики успешно получен! Спасибо, что отправили его правильным способом — ответом на исходное сообщение бота.",
"",
"📸 **ДОКАЗАТЕЛЬСТВО ПОЛУЧЕНО И СОХРАНЕНО.**",
"",
"📨 Ваша заявка на получение роли **Администратора** успешно создана и передана уполномоченному руководству сервера **GTIphoneXTools | OFFICIAL**.",
"",
"⏳ **ЧТО БУДЕТ ДАЛЬШЕ:**",
"• Руководство проверит скриншот статистики вашего игрового персонажа.",
"• После проверки будет принято решение об одобрении или отказе.",
"• Если заявка будет одобрена, бот автоматически выдаст вам настроенную роль администратора.",
"• Если заявка будет отклонена, бот отправит вам личное сообщение с причиной отказа.",
"",
"🔔 **Ожидайте результат в личных сообщениях Discord.** Повторно отправлять заявку, пока эта заявка находится на рассмотрении, не нужно.",
"",
"Обратите внимание: получение скриншота подтверждает создание заявления, но не означает автоматическое одобрение. До положительного решения руководства роль администратора не выдаётся.",
"",
"Спасибо за интерес к команде **GTIphoneXTools | OFFICIAL**!"
].join("\n")).setFooter({text:"GTIphoneXTools | OFFICIAL • Заявление принято"})]}).catch(()=>{});}catch(e){console.error(e);a.status="awaiting";delete a.dueAt;if(a.image&&fs.existsSync(a.image))fs.unlinkSync(a.image);delete a.image;saveDb();await replyDM(m,[
"❌ **НЕ УДАЛОСЬ СОЗДАТЬ ЗАЯВЛЕНИЕ**",
"",
"Бот получил ваше изображение, однако во время сохранения доказательства или отправки заявления произошла техническая ошибка.",
"",
"Пожалуйста, не отправляйте несколько заявок подряд. Проверьте, что вы ответили именно на исходное сообщение-запрос, и попробуйте отправить скриншот ещё раз.",
"",
"🔗 **Исходное сообщение-запрос:**",
originalUrl,
"",
"Если ошибка повторяется, обратитесь к руководству сервера **GTIphoneXTools | OFFICIAL** и сообщите, что бот не смог обработать скриншот. Ваше заявление пока не передано на рассмотрение."
].join("\n")).catch(()=>{});}}
async function decide(i,c,yes,id,reason){const a=db[id];if(!a||a.status!=="pending"){await i.reply({content:"⚠️ **ЗАЯВЛЕНИЕ УЖЕ НЕ ОЖИДАЕТ РАССМОТРЕНИЯ**\n\nЭта заявка уже была обработана, отменена либо не найдена в базе данных. Обновите список заявлений и выберите актуальную заявку.",ephemeral:true});return;}if(!canReview(i)){await i.reply({content:"🔒 **НЕДОСТАТОЧНО ПРАВ ДЛЯ РАССМОТРЕНИЯ**\n\nУ вас нет назначенной роли проверяющего для системы выдачи ролей GTIphoneXTools | OFFICIAL. Если вы считаете, что это ошибка, обратитесь к OWNER сервера.",ephemeral:true});return;}if(busy.has(id)){await i.reply({content:"⏳ **ЗАЯВЛЕНИЕ УЖЕ ОБРАБАТЫВАЕТСЯ**\n\nДругой проверяющий уже выполняет действие с этой заявкой. Подождите несколько секунд и обновите сообщение.",ephemeral:true});return;}busy.add(id);try{if(yes){const g=await c.guilds.fetch(a.guildId),m=await g.members.fetch(a.userId),r=await g.roles.fetch(cfg.adminRoleId);await m.roles.add(r);a.grantedRoleName=r.name;a.status="approved";}else{a.status="rejected";a.rejectionReason=reason||"Причина не указана";}a.reviewedBy=i.user.id;a.reviewedAt=new Date().toISOString();saveDb();const ch=await c.channels.fetch(cfg.applicationsChannelId).catch(()=>null),msg=ch?.isTextBased()?await ch.messages.fetch(a.messageId).catch(()=>null):null;if(msg)await msg.edit({embeds:[card(a,a.status)],components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rp:done").setLabel("Рассмотрено").setStyle(ButtonStyle.Secondary).setDisabled(true),new ButtonBuilder().setCustomId("rp:cleanup:"+a.id).setLabel("Удалить сообщения в ЛС").setEmoji("🗑️").setStyle(ButtonStyle.Danger))]});await log(c,a,a.status);await notify(c,a.userId,yes?"🎉 ВАША ЗАЯВКА ОДОБРЕНА":"❌ ВАША ЗАЯВКА ОТКЛОНЕНА",yes?[
"Поздравляем! Руководство сервера **GTIphoneXTools | OFFICIAL** внимательно рассмотрело ваше заявление и приняло положительное решение.",
"",
"✅ **ВАША ЗАЯВКА НА РОЛЬ АДМИНИСТРАТОРА ОДОБРЕНА.**",
"",
"🛡️ **Вам успешно выдана роль:** "+(a.grantedRoleName||"Администратор"),
"",
"Теперь вам доступны соответствующие разделы и возможности сервера в соответствии с выданной ролью.",
"",
"🤝 Добро пожаловать в команду **GTIphoneXTools | OFFICIAL**! Мы рады, что вы присоединились к администрации. Желаем успехов, внимательности, справедливости и ответственного выполнения своих обязанностей.",
"",
"Пожалуйста, ознакомьтесь с правилами и внутренними инструкциями команды, если они опубликованы на сервере.",
"",
"Спасибо за желание помогать нашему сообществу и делать его лучше!"
].join("\n"): [
"Благодарим вас за ожидание. Руководство сервера **GTIphoneXTools | OFFICIAL** рассмотрело ваше заявление на получение роли администратора и приняло решение об отказе.",
"",
"❌ **ВАША ЗАЯВКА ОТКЛОНЕНА.**",
"",
"📋 **ПРИЧИНА ОТКАЗА, УКАЗАННАЯ ПРОВЕРЯЮЩИМ:**",
reason||"Руководство не указало дополнительную причину.",
"",
"На основании этого решения роль администратора не была выдана.",
"",
"🔄 **МОЖНО ЛИ ПОДАТЬ ЗАЯВКУ ПОВТОРНО?**",
"Да. Если вы исправили указанную причину и по-прежнему хотите присоединиться к команде, вы можете вернуться в канал выдачи ролей, выбрать «Получить роль администратора» и пройти процедуру подачи заново.",
"",
"Перед повторной отправкой внимательно проверьте скриншот статистики и убедитесь, что он соответствует требованиям.",
"",
"Спасибо за интерес к **GTIphoneXTools | OFFICIAL** и понимание решения руководства."
].join("\n"));await i.reply({content:yes?"✅ **ЗАЯВЛЕНИЕ ОДОБРЕНО**\n\nРешение сохранено в журнале, участнику отправлено личное сообщение, настроенная роль администратора успешно выдана.":"❌ **ЗАЯВЛЕНИЕ ОТКЛОНЕНО**\n\nПричина отказа сохранена в журнале, участнику отправлено личное сообщение с указанной причиной.",ephemeral:true});}catch(e){console.error(e);await i.reply({content:"⚠️ **НЕ УДАЛОСЬ ЗАВЕРШИТЬ РАССМОТРЕНИЕ**\n\nПроизошла техническая ошибка при обработке заявления: "+e.message+"\n\nПроверьте права бота на управление ролями и сообщениями, а затем попробуйте ещё раз. Если ошибка сохраняется, обратитесь к OWNER сервера.",ephemeral:true}).catch(()=>{});}finally{busy.delete(id);}}
async function event(i,c,remove){const g=await c.guilds.fetch(i.guildId),m=await g.members.fetch(i.user.id);if(remove){const removed=[];for(const id of [cfg.adminRoleId,cfg.eventRoleId].filter(Boolean)){const r=await g.roles.fetch(id).catch(()=>null);if(r&&m.roles.cache.has(id)){await m.roles.remove(r);removed.push(r.name);}}const e=new EmbedBuilder().setColor(cfg.color).setTitle(removed.length?"👤 РОЛЬ УСПЕШНО СНЯТА":"ℹ️ НЕТ РОЛЕЙ ДЛЯ СНЯТИЯ").setDescription(removed.length?[
"Запрос на снятие роли обработан. С вашего аккаунта на сервере **GTIphoneXTools | OFFICIAL** успешно сняты следующие роли:",
"",
...removed.map(x=>"• **"+x+"**"),
"",
"Если вы сняли роль по ошибке и хотите получить её снова, вернитесь в канал выдачи ролей и выберите соответствующую категорию.",
"",
"Спасибо, что пользуетесь системой выдачи ролей GTIphoneXTools | OFFICIAL."
].join("\n"): [
"На данный момент у вас нет ролей, выданных через эту панель, которые можно снять.",
"",
"Если вы хотите получить роль, вернитесь к панели выдачи ролей и выберите нужную категорию.",
"",
"Если вы считаете, что роль должна быть у вас, но она отсутствует, обратитесь к руководству сервера."
].join("\n")).setFooter({text:"GTIphoneXTools | OFFICIAL • Управление ролями"});await i.reply({embeds:[e],ephemeral:true});return;}if(!cfg.eventRoleId){await i.reply({content:"⚙️ **РОЛЬ УЧАСТНИКА МЕРОПРИЯТИЙ ЕЩЁ НЕ НАСТРОЕНА**\n\nАвтоматическая выдача этой роли пока недоступна. Пожалуйста, сообщите OWNER сервера GTIphoneXTools | OFFICIAL, чтобы он назначил роль в настройках панели. После настройки вы сможете выбрать эту категорию повторно.",ephemeral:true});return;}const r=await g.roles.fetch(cfg.eventRoleId);if(!m.roles.cache.has(r.id)){await m.roles.add(r);const e=new EmbedBuilder().setColor(0x2ECC71).setTitle("🎉 ВЫ УСПЕШНО ПОЛУЧИЛИ РОЛЬ УЧАСТНИКА МЕРОПРИЯТИЙ!").setDescription([
"Поздравляем! Система выдачи ролей сервера **GTIphoneXTools | OFFICIAL** успешно обработала ваш запрос.",
"",
"🎊 **Вам выдана роль:** "+r.name,
"",
"С этой ролью вы сможете следить за новостями о предстоящих мероприятиях, получать соответствующие уведомления и участвовать в активностях нашего сообщества.",
"",
"📢 Рекомендуем следить за объявлениями сервера, чтобы не пропустить новые события и важную информацию.",
"",
"Если вы захотите отказаться от этой роли, воспользуйтесь кнопкой **«Снять роль»** под панелью выдачи ролей.",
"",
"Спасибо за участие в жизни **GTIphoneXTools | OFFICIAL**. Желаем приятного общения и ярких мероприятий!"
].join("\n")).setFooter({text:"GTIphoneXTools | OFFICIAL • Роль выдана автоматически"});await i.reply({embeds:[e],ephemeral:true});}else{await i.reply({embeds:[new EmbedBuilder().setColor(cfg.color).setTitle("🎉 ЭТА РОЛЬ УЖЕ У ВАС").setDescription("У вас уже есть роль **"+r.name+"**. Повторно получать её не требуется.\n\nСледите за объявлениями и новостями сервера **GTIphoneXTools | OFFICIAL**, чтобы быть в курсе предстоящих мероприятий.").setFooter({text:"GTIphoneXTools | OFFICIAL"})],ephemeral:true});}}
function status(){const c=x=>x?"<#"+x+">":"Не задано",r=x=>x?"<@&"+x+">":"Не задана";return new EmbedBuilder().setColor(cfg.color).setTitle("⚙️ CONFIGURE PANEL").addFields({name:"Панель",value:c(cfg.panelChannelId),inline:true},{name:"Заявки",value:c(cfg.applicationsChannelId),inline:true},{name:"Журнал",value:c(cfg.historyChannelId),inline:true},{name:"ADMINISTRATION",value:r(cfg.adminRoleId),inline:true},{name:"EVENT MEMBER",value:r(cfg.eventRoleId),inline:true},{name:"Проверяющие",value:cfg.reviewerRoleIds.map(r).join(", ")||"Только OWNER"});}
const colors=[{label:"Синий",value:"5865F2",emoji:"🔵"},{label:"Зелёный",value:"248046",emoji:"🟢"},{label:"Красный",value:"ED4245",emoji:"🔴"},{label:"Золотой",value:"D4AF37",emoji:"🟡"},{label:"Фиолетовый",value:"9B59B6",emoji:"🟣"},{label:"Бирюзовый",value:"1ABC9C",emoji:"🩵"},{label:"Белый",value:"FFFFFF",emoji:"⚪"},{label:"Чёрный",value:"111111",emoji:"⚫"}];
function cfgHome(){const e=new EmbedBuilder().setColor(cfg.color).setTitle("⚙️ НАСТРОЙКА ПАНЕЛИ РОЛЕЙ").setDescription("Все параметры системы настраиваются здесь. Выберите раздел.").addFields({name:"Каналы",value:"Панель: "+(cfg.panelChannelId?"<#"+cfg.panelChannelId+">":"не задана")+"\nЗаявления: "+(cfg.applicationsChannelId?"<#"+cfg.applicationsChannelId+">":"не заданы")+"\nЖурнал: "+(cfg.historyChannelId?"<#"+cfg.historyChannelId+">":"не задан")},{name:"Роли",value:"Администратор: "+(cfg.adminRoleId?"<@&"+cfg.adminRoleId+">":"не задана")+"\nМероприятия: "+(cfg.eventRoleId?"<@&"+cfg.eventRoleId+">":"не задана")+"\nПроверяющие: "+(cfg.reviewerRoleIds.map(x=>"<@&"+x+">").join(", ")||"только OWNER")},{name:"Сроки",value:"Скриншот: "+cfg.screenshotMinutes+" мин.\nРассмотрение: "+cfg.reviewHours+" ч."});return{embeds:[e],components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rp:cfg:appearance").setLabel("Оформление").setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId("rp:cfg:roles").setLabel("Роли").setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId("rp:cfg:channels").setLabel("Каналы").setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId("rp:cfg:timers").setLabel("Заявления").setStyle(ButtonStyle.Secondary))]};}
function cfgAppearance(){return{embeds:[new EmbedBuilder().setColor(cfg.color).setTitle("🖼️ ОФОРМЛЕНИЕ ПАНЕЛИ").setDescription("Выберите готовый цвет Embed. Баннер/GIF отображается внизу главного Embed.\n\nТекущий баннер: "+(cfg.media.panel?"✅ Загружен":"⚠️ Пока не загружен")+".\n\nЧтобы добавить или заменить его, нажмите кнопку ниже и отправьте PNG, JPG, WEBP или GIF файлом в личные сообщения бота (до 8 МБ). После загрузки опубликованная панель обновится автоматически.")],components:[new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId("rp:cfg:color").setPlaceholder("Выберите цвет Embed").addOptions(colors.map(x=>({label:x.label,value:x.value,emoji:x.emoji})))),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rp:cfg:upload").setLabel("Загрузить баннер / GIF").setStyle(ButtonStyle.Primary)),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rp:cfg:home").setLabel("Назад").setStyle(ButtonStyle.Secondary))]};}
function cfgRoles(){return{embeds:[new EmbedBuilder().setColor(cfg.color).setTitle("👥 НАСТРОЙКА РОЛЕЙ").setDescription("Выберите роли в каждом меню. Настройки сохраняются автоматически.")],components:[new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId("rp:cfg:adminrole").setPlaceholder("Роль после одобрения заявления").setMinValues(1).setMaxValues(1)),new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId("rp:cfg:eventrole").setPlaceholder("Роль участника мероприятий").setMinValues(1).setMaxValues(1)),new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId("rp:cfg:reviewers").setPlaceholder("Кто может рассматривать заявления").setMinValues(0).setMaxValues(10)),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rp:cfg:home").setLabel("Назад").setStyle(ButtonStyle.Secondary))]};}
function cfgChannels(){return{embeds:[new EmbedBuilder().setColor(cfg.color).setTitle("📁 НАСТРОЙКА КАНАЛОВ").setDescription("Выберите каналы публикации панели, поступления заявлений и журнала.")],components:[new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId("rp:cfg:panelchannel").setPlaceholder("Канал публикации панели").setChannelTypes(ChannelType.GuildText)),new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId("rp:cfg:applications").setPlaceholder("Канал заявлений").setChannelTypes(ChannelType.GuildText)),new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId("rp:cfg:history").setPlaceholder("Канал журнала").setChannelTypes(ChannelType.GuildText)),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rp:cfg:createchannels").setLabel("Создать два канала автоматически").setStyle(ButtonStyle.Success)),new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rp:cfg:home").setLabel("Назад").setStyle(ButtonStyle.Secondary))]};}
function cfgTimers(){const m=new ModalBuilder().setCustomId("rp:cfg:timermodal").setTitle("Сроки заявлений"),a=new TextInputBuilder().setCustomId("screenshot").setLabel("Ожидание скриншота (1–60 минут)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(cfg.screenshotMinutes)),b=new TextInputBuilder().setCustomId("review").setLabel("Рассмотрение (1–168 часов)").setStyle(TextInputStyle.Short).setRequired(true).setValue(String(cfg.reviewHours));m.addComponents(new ActionRowBuilder().addComponents(a),new ActionRowBuilder().addComponents(b));return m;}
const commands=[new SlashCommandBuilder().setName("panel").setDescription("Опубликовать панель выбора ролей"),new SlashCommandBuilder().setName("setuppanel").setDescription("Открыть единое меню настройки панели ролей")].map(x=>x.toJSON());
async function updatePublishedPanel(c){if(!cfg.panelChannelId||!cfg.panelMessageId)return;const ch=await c.channels.fetch(cfg.panelChannelId).catch(()=>null),m=ch?.isTextBased()?await ch.messages.fetch(cfg.panelMessageId).catch(()=>null):null;if(m)await m.edit(panel()).catch(console.error);}
async function handle(i,c){
if(i.isChatInputCommand()&&i.commandName==="panel"){if(!isOwner(i.user.id)){await i.reply({content:"Только OWNER может публиковать панель.",ephemeral:true});return true;}const ch=cfg.panelChannelId&&await c.channels.fetch(cfg.panelChannelId).catch(()=>null);if(!ch?.isTextBased()){await i.reply({content:"Сначала откройте /setuppanel и выберите раздел «Каналы».",ephemeral:true});return true;}let sent=null;if(cfg.panelMessageId){const old=await ch.messages.fetch(cfg.panelMessageId).catch(()=>null);if(old)sent=await old.edit(panel());}if(!sent)sent=await ch.send(panel());cfg.panelMessageId=sent.id;saveCfg();await i.reply({content:"Панель опубликована или обновлена в <#"+ch.id+">.",ephemeral:true});return true;}
if(i.isChatInputCommand()&&i.commandName==="setuppanel"){if(!isOwner(i.user.id)){await i.reply({content:"Только OWNER может менять настройки панели.",ephemeral:true});return true;}cfg.guildId=i.guildId;await i.reply({...cfgHome(),ephemeral:true});return true;}
if(i.customId?.startsWith("rp:cfg:")&&!isOwner(i.user.id)){await i.reply({content:"Только OWNER может менять настройки панели.",ephemeral:true});return true;}
if(i.isButton()&&i.customId.startsWith("rp:cfg:")){const k=i.customId.slice(7);if(k==="home")await i.update(cfgHome());else if(k==="appearance")await i.update(cfgAppearance());else if(k==="roles")await i.update(cfgRoles());else if(k==="channels")await i.update(cfgChannels());else if(k==="createchannels"){await i.deferUpdate();try{const g=await c.guilds.fetch(i.guildId);let app=g.channels.cache.find(x=>x.type===ChannelType.GuildText&&x.name==="applications");let hist=g.channels.cache.find(x=>x.type===ChannelType.GuildText&&x.name==="application-history");if(!app)app=await g.channels.create({name:"applications",type:ChannelType.GuildText,topic:"Заявления на получение роли администратора GTIphoneXTools"});if(!hist)hist=await g.channels.create({name:"application-history",type:ChannelType.GuildText,topic:"История рассмотрения заявлений GTIphoneXTools"});cfg.guildId=g.id;cfg.applicationsChannelId=app.id;cfg.historyChannelId=hist.id;saveCfg();await i.editReply({...cfgChannels(),content:"✅ Каналы созданы и автоматически назначены:\n📨 Заявления: <#"+app.id+">\n📚 Журнал: <#"+hist.id+">"});}catch(e){await i.followUp({content:"Не удалось создать каналы. Проверьте разрешение бота «Управлять каналами». Ошибка: "+e.message,ephemeral:true}).catch(()=>{});}}else if(k==="timers")await i.showModal(cfgTimers());else if(k==="upload"){try{const u=await c.users.fetch(i.user.id);await u.send({embeds:[new EmbedBuilder().setColor(cfg.color).setTitle("📤 ЗАГРУЗКА БАННЕРА / GIF").setDescription("Отправьте сюда изображение PNG, JPG, WEBP или GIF размером до 8 МБ.")],components:[dmDeleteRow(i.user.id)]});pendingMedia.add(i.user.id);await i.reply({content:"📩 Инструкция отправлена в личные сообщения. Прикрепите туда баннер или GIF.",ephemeral:true});}catch{await i.reply({content:"Не удалось отправить ЛС. Разрешите личные сообщения от бота.",ephemeral:true});}}return true;}
if(i.isStringSelectMenu()&&i.customId==="rp:cfg:color"){cfg.color=parseInt(i.values[0],16);saveCfg();await i.update(cfgAppearance());await updatePublishedPanel(c);return true;}
if(i.isRoleSelectMenu()&&i.customId.startsWith("rp:cfg:")){if(i.customId==="rp:cfg:adminrole")cfg.adminRoleId=i.values[0];else if(i.customId==="rp:cfg:eventrole")cfg.eventRoleId=i.values[0];else if(i.customId==="rp:cfg:reviewers")cfg.reviewerRoleIds=i.values;saveCfg();await i.reply({content:"✅ Роли сохранены.",ephemeral:true});return true;}
if(i.isChannelSelectMenu()&&i.customId.startsWith("rp:cfg:")){if(i.customId==="rp:cfg:panelchannel")cfg.panelChannelId=i.values[0];else if(i.customId==="rp:cfg:applications")cfg.applicationsChannelId=i.values[0];else if(i.customId==="rp:cfg:history")cfg.historyChannelId=i.values[0];cfg.guildId=i.guildId;saveCfg();await i.reply({content:"✅ Канал сохранён.",ephemeral:true});return true;}
if(i.isModalSubmit()&&i.customId==="rp:cfg:timermodal"){const a=Number(i.fields.getTextInputValue("screenshot")),b=Number(i.fields.getTextInputValue("review"));if(!Number.isInteger(a)||a<1||a>60||!Number.isInteger(b)||b<1||b>168){await i.reply({content:"Укажите корректные целые числа: 1–60 минут и 1–168 часов.",ephemeral:true});return true;}cfg.screenshotMinutes=a;cfg.reviewHours=b;saveCfg();await i.reply({content:"✅ Сроки сохранены.",ephemeral:true});return true;}
if(i.isModalSubmit()&&i.customId.startsWith("rp:reject:")){const id=i.customId.slice("rp:reject:".length),reason=i.fields.getTextInputValue("reason").trim();if(!reason){await i.reply({content:"Укажите причину отказа.",ephemeral:true});return true;}await decide(i,c,false,id,reason);return true;}
if(i.isStringSelectMenu()&&i.customId==="rp:choose"){if(i.values[0]==="admin")await begin(i,c);else await event(i,c,false);return true;}
if(i.isButton()&&i.customId==="rp:cancel"){const a=Object.values(db).find(x=>x.userId===i.user.id&&["awaiting","pending"].includes(x.status));if(!a){await i.reply({content:"У вас нет активного заявления.",ephemeral:true});return true;}a.status="cancelled";a.cancelledAt=new Date().toISOString();saveDb();if(a.messageId){const ch=await c.channels.fetch(cfg.applicationsChannelId).catch(()=>null),m=ch?.isTextBased()?await ch.messages.fetch(a.messageId).catch(()=>null):null;if(m)await m.edit({embeds:[card(a,"Отменено пользователем")],components:[]}).catch(()=>{});}await log(c,a,"Отменено пользователем");await i.reply({embeds:[new EmbedBuilder().setColor(0xE74C3C).setTitle("🚫 ЗАЯВЛЕНИЕ УСПЕШНО ОТМЕНЕНО").setDescription([
"Вы отменили своё заявление на получение роли **Администратора** на сервере **GTIphoneXTools | OFFICIAL**.",
"",
"📌 **ЧТО ПРОИЗОШЛО:**",
"• Ваша заявка больше не находится на рассмотрении.",
"• Руководство получит обновлённый статус заявления в журнале.",
"• Роль администратора не будет выдана по этой заявке.",
"",
"🔄 **ЕСЛИ ВЫ ПЕРЕДУМАЛИ:**",
"Вы можете вернуться в канал выдачи ролей, снова выбрать пункт «Получить роль администратора» и начать подачу заново.",
"",
"Перед повторной подачей убедитесь, что готовы отправить скриншот статистики игрового персонажа ответом на сообщение бота в течение установленного времени.",
"",
"Спасибо, что сообщили системе о своём решении."
].join("\\n")).setFooter({text:"GTIphoneXTools | OFFICIAL • Управление заявлением"})],ephemeral:true});return true;}
if(i.isButton()&&i.customId==="rp:admin"){await begin(i,c);return true;}if(i.isButton()&&i.customId==="rp:event"){await event(i,c,false);return true;}if(i.isButton()&&i.customId==="rp:remove"){await event(i,c,true);return true;}if(i.isButton()&&i.customId.startsWith("rp:cleanup:")){const id=i.customId.slice("rp:cleanup:".length),a=db[id];if(!a||!["approved","rejected"].includes(a.status)){await i.reply({content:"Заявка не найдена или ещё не завершена.",ephemeral:true});return true;}if(!canReview(i)){await i.reply({content:"🔒 У вас нет прав для удаления сообщений по этой заявке.",ephemeral:true});return true;}await i.deferReply({ephemeral:true});const deleted=await cleanupApplicationDM(c,a);await i.editReply(deleted?"🗑️ Удалено сообщений бота в личных сообщениях заявителя: "+deleted+". Сообщения пользователя и скриншоты не затронуты.":"Подходящие сообщения бота не найдены или личные сообщения недоступны.");await i.message.edit({components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("rp:done").setLabel("Рассмотрено").setStyle(ButtonStyle.Secondary).setDisabled(true),new ButtonBuilder().setCustomId("rp:cleanup-done:"+id).setLabel("Сообщения удалены").setEmoji("✅").setStyle(ButtonStyle.Secondary).setDisabled(true))]}).catch(()=>{});return true;}if(i.isButton()&&i.customId.startsWith("rp:yes:")){await decide(i,c,true,i.customId.split(":")[2]);return true;}if(i.isButton()&&i.customId.startsWith("rp:no:")){const id=i.customId.split(":")[2],modal=new ModalBuilder().setCustomId("rp:reject:"+id).setTitle("Причина отказа"),field=new TextInputBuilder().setCustomId("reason").setLabel("Укажите причину отказа").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000);modal.addComponents(new ActionRowBuilder().addComponents(field));await i.showModal(modal);return true;}return false;
}
async function onMessage(m,c){if(m.author?.bot)return;if(m.channel?.isDMBased()&&pendingMedia.has(m.author.id)&&m.attachments?.size){const a=m.attachments.find(isImage);if(!a){await replyDM(m,"Прикрепите PNG, JPG, WEBP или GIF до 8 МБ.").catch(()=>{});return;}try{const p=await store(a,mediaDir),old=cfg.media.panel;cfg.media.panel=p;saveCfg();pendingMedia.delete(m.author.id);await updatePublishedPanel(c);if(old&&old.startsWith(mediaDir)&&fs.existsSync(old))fs.unlinkSync(old);await replyDM(m,"✅ **Баннер сохранён!** Он размещён в нижней части Embed. Опубликованная панель обновлена.").catch(()=>{});}catch(e){await replyDM(m,"Не удалось сохранить файл: "+e.message).catch(()=>{});}return;}await intake(m,c);}
function start(c){c.on("messageCreate",m=>onMessage(m,c).catch(console.error));c.once("ready",()=>{checkDeadlines(c).catch(console.error);setInterval(()=>checkDeadlines(c).catch(console.error),30000).unref?.();});}
module.exports={commands,handle,start};
