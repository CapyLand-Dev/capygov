package net.capyland.elections

import io.papermc.paper.dialog.Dialog
import io.papermc.paper.dialog.DialogResponseView
import io.papermc.paper.registry.data.dialog.ActionButton
import io.papermc.paper.registry.data.dialog.DialogBase
import io.papermc.paper.registry.data.dialog.action.DialogAction
import io.papermc.paper.registry.data.dialog.body.DialogBody
import io.papermc.paper.registry.data.dialog.input.DialogInput
import io.papermc.paper.registry.data.dialog.type.DialogType
import net.capyland.elections.Store.VoteResult
import net.kyori.adventure.text.Component
import net.kyori.adventure.text.Component.text
import net.kyori.adventure.text.event.ClickCallback
import net.kyori.adventure.text.event.ClickEvent
import net.kyori.adventure.text.format.NamedTextColor
import org.bukkit.entity.Player
import java.time.Duration
import java.time.Instant

/**
 * Голосування в діалогах: кандидати → підтвердження з частиною коду → код бюлетеня.
 * Вибір і код не проходять через чат чи команди. Не логувати тут ні вибір, ні код.
 */
class VoteFlow(private val plugin: ElectionsPlugin) {

    fun open(player: Player) {
        val all = plugin.elections
        val voting = all.filter { it.state() == ElectionState.VOTING }
        if (voting.isEmpty()) return showSchedule(player, all)
        val here = voting.filter { atStation(player, it.config) }
        if (here.isEmpty()) return showStations(player, voting)
        val ready = here.filter { it.stored.snapshotDone }
        if (ready.isEmpty()) return player.error("Голосування ще не відкрилося. Спробуйте за хвилину.")

        val id = player.uniqueId
        plugin.withStore({ s -> ready.map { Triple(it, s.isEligible(it.config.id, id), s.hasVoted(it.config.id, id)) } }) { r ->
            val rows = r.getOrElse { return@withStore player.error("Не вдалося відкрити бюлетень. Спробуйте ще раз.") }
            val open = rows.firstOrNull { (_, eligible, voted) -> eligible && !voted }
            when {
                open != null -> showBallot(player, open.first, open.first.candidates.shuffled())
                rows.any { (_, _, voted) -> voted } -> player.error("Ви вже проголосували.")
                else -> {
                    val req = rows.first().first.config.voter
                    player.error("Вас немає у списку виборців. На початок голосування потрібно було мати ${req.minPlaytimeHours} год гри та акаунт віком від ${req.minAccountAgeDays} дн.")
                }
            }
        }
    }

    private fun showBallot(player: Player, e: ElectionView, order: List<Candidate>) {
        val buttons = order.map { c ->
            button(c.label(), c.partyName?.let { text("Голова: ${c.nickname}") }, action(player) { showConfirm(player, e, order, c) })
        }
        player.showDialog(dialog(
            DialogBase.builder(text(e.config.menuTitle))
                .body(listOf(message(e.config.intro ?: e.config.title), message("Оберіть, за кого голосуєте. Порядок випадковий."))),
            DialogType.multiAction(buttons).columns(1).exitAction(button(text("Закрити"), null, null)).build(),
        ))
    }

    private fun showConfirm(player: Player, e: ElectionView, order: List<Candidate>, c: Candidate, problem: String? = null) {
        val body = buildList {
            add(DialogBody.plainMessage(text("Ваш вибір: ").append(c.label().color(NamedTextColor.GOLD))))
            add(message("Після підтвердження змінити голос не можна."))
            add(message("Придумайте свою частину коду бюлетеня: 3–12 латинських літер або цифр. Не використовуйте свій нік."))
            if (problem != null) add(DialogBody.plainMessage(text(problem, NamedTextColor.RED)))
        }
        val confirm = action(player) { view ->
            val part = BallotCode.normalizePlayerPart(view.getText(CODE_FIELD))
            when {
                part == null -> showConfirm(player, e, order, c, "Потрібно 3–12 латинських літер або цифр.")
                part == player.name.uppercase() -> showConfirm(player, e, order, c, "Нік видасть ваш голос усім. Придумайте інше.")
                !atStation(player, e.config) -> player.error("Голос не зараховано: ви відійшли від дільниці.")
                else -> cast(player, e, c, part)
            }
        }
        player.showDialog(dialog(
            DialogBase.builder(text(e.config.confirmTitle)).body(body)
                .inputs(listOf(DialogInput.text(CODE_FIELD, text("Ваша частина коду")).maxLength(12).build())),
            DialogType.confirmation(
                button(text("Проголосувати", NamedTextColor.GREEN), null, confirm),
                button(text("Назад"), null, action(player) { showBallot(player, e, order) }),
            ),
        ))
    }

    private fun cast(player: Player, e: ElectionView, c: Candidate, part: String) {
        val id = player.uniqueId
        val now = Instant.now() // момент натискання, а не черги бази
        plugin.withStore({ s -> s.castVote(e.config.id, id, c.id, part, now) }) { r ->
            when (val v = r.getOrNull()) {
                is VoteResult.Ok -> showCode(player, v.code)
                VoteResult.AlreadyVoted -> player.error("Ви вже проголосували.")
                VoteResult.NotOpen -> player.error("Голос не зараховано: голосування закрито.")
                VoteResult.NotEligible, VoteResult.BadCandidate -> player.error("Голос не зараховано. Відкрийте бюлетень ще раз.")
                null -> {
                    plugin.logger.severe("Помилка запису голосу: ${r.exceptionOrNull()?.javaClass?.simpleName}")
                    player.error("Сталася помилка. Відкрийте бюлетень ще раз: двічі голос не зарахується.")
                }
            }
        }
    }

    private fun showCode(player: Player, code: String) {
        player.showDialog(dialog(
            DialogBase.builder(text("Голос зараховано"))
                .pause(false)
                .afterAction(DialogBase.DialogAfterAction.NONE) // після копіювання вікно лишається
                .body(listOf(
                    message("Ваш код бюлетеня:"),
                    DialogBody.plainMessage(text(code, NamedTextColor.GOLD)),
                    message("Збережіть його зараз: повторно показати код неможливо. За ним ви знайдете свій бюлетень у результатах на сайті."),
                    message("Не показуйте код іншим, якщо не хочете розкрити свій вибір."),
                )),
            DialogType.confirmation(
                button(text("Скопіювати код"), null, DialogAction.staticAction(ClickEvent.copyToClipboard(code))),
                button(text("Готово"), null, action(player) { player.closeDialog() }),
            ),
        ))
    }

    // ---------- повідомлення ----------
    private fun showSchedule(player: Player, all: List<ElectionView>) {
        val now = Instant.now()
        val next = all.filter { it.state(now) in UPCOMING }.minByOrNull { it.config.votingStartsAt }
            ?: return player.sendMessage(text("Зараз немає запланованих виборів."))
        player.sendMessage(text("${next.config.title}: голосування почнеться через ${duration(Duration.between(now, next.config.votingStartsAt))}."))
    }

    private fun showStations(player: Player, voting: List<ElectionView>) {
        for (e in voting) {
            player.sendMessage(text("${e.config.title}: голосування триває. Підійдіть до дільниці й напишіть /vybory.", NamedTextColor.GOLD))
            for (s in e.config.stations) player.sendMessage(text("• ${s.name}: ${s.x} ${s.y} ${s.z} (${s.world})"))
        }
    }

    // ---------- службове ----------
    private fun atStation(p: Player, cfg: ElectionConfig): Boolean = cfg.stations.any { s ->
        val l = p.location
        val dx = l.x - (s.x + 0.5); val dy = l.y - s.y; val dz = l.z - (s.z + 0.5)
        p.world.name == s.world && dx * dx + dy * dy + dz * dz <= s.radius.toDouble() * s.radius
    }

    private fun dialog(base: DialogBase.Builder, type: DialogType): Dialog = Dialog.create { it.empty().base(base.build()).type(type) }

    private fun button(label: Component, tooltip: Component?, action: DialogAction?): ActionButton =
        ActionButton.create(label, tooltip, 200, action)

    /** Одноразова дія, прив'язана до гравця. */
    private fun action(owner: Player, run: (DialogResponseView) -> Unit): DialogAction = DialogAction.customClick(
        { view, audience -> if (audience is Player && audience.uniqueId == owner.uniqueId) plugin.onMain { run(view) } },
        ClickCallback.Options.builder().uses(1).lifetime(Duration.ofMinutes(10)).build(),
    )

    private fun message(s: String): DialogBody = DialogBody.plainMessage(text(s))
    private fun Candidate.label(): Component = text(partyName ?: nickname)
    private fun Player.error(s: String) = sendMessage(text(s, NamedTextColor.RED))

    private fun duration(d: Duration): String = when {
        d.toDays() > 0 -> "${d.toDays()} дн ${d.toHoursPart()} год"
        d.toHours() > 0 -> "${d.toHours()} год ${d.toMinutesPart()} хв"
        else -> "${d.toMinutes() + 1} хв"
    }

    private companion object {
        const val CODE_FIELD = "code"
        val UPCOMING = setOf(ElectionState.SCHEDULED, ElectionState.REGISTRATION, ElectionState.CAMPAIGN)
    }
}
