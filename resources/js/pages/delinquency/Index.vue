<script setup lang="ts">
import InputError from '@/components/InputError.vue';
import AppLayout from '@/layouts/AppLayout.vue';
import { Head, Link, useForm } from '@inertiajs/vue3';
import { Search, Tag as TagIcon, X } from 'lucide-vue-next';
import { computed, nextTick, ref } from 'vue';

type Office = { id: number; code: string; name: string };
type TagInfo = {
    label: string;
    tag: string;
    note: string;
    tagged_by: string | null;
    tagged_at: string;
    acknowledged_by: string | null;
    acknowledged_at: string | null;
};
type Row = {
    id: number;
    barcode: string;
    subject_matter: string;
    details_hidden: boolean;
    document_type: string | null;
    category: string;
    office: Office | null;
    held_since: string;
    held_minutes: number;
    allowed_minutes: number;
    tag: TagInfo | null;
};

const props = defineProps<{
    rows: Row[];
    tags: { value: string; label: string }[];
    offices: Office[];
    asOf: string;
}>();

const search = ref('');
const officeFilter = ref<number | ''>('');
const tagFilter = ref<'all' | 'untagged' | 'tagged'>('all');

const filteredRows = computed(() => {
    const term = search.value.trim().toLowerCase();
    return props.rows.filter((row) => {
        if (officeFilter.value !== '' && row.office?.id !== officeFilter.value) return false;
        if (tagFilter.value === 'untagged' && row.tag) return false;
        if (tagFilter.value === 'tagged' && !row.tag) return false;
        return !term || row.barcode.toLowerCase().includes(term) || row.subject_matter.toLowerCase().includes(term);
    });
});
const untaggedCount = computed(() => props.rows.filter((row) => !row.tag).length);

/** "2 d 5 h" from minutes: the time over the office's allowed holding time. */
function duration(minutes: number): string {
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return `${days} d ${hours} h`;
    return hours > 0 ? `${hours} h` : `${minutes % 60} min`;
}

const tagging = ref<Row | null>(null);
const form = useForm({ tag: '', note: '' });
const noteField = ref<HTMLTextAreaElement | null>(null);
function openTag(row: Row) {
    tagging.value = row;
    form.reset();
    form.clearErrors();
    form.tag = props.tags[0]?.value ?? '';
    // Focus inside the modal so Esc closes it and keyboard users start where they type.
    nextTick(() => noteField.value?.focus());
}
function submitTag() {
    if (!tagging.value) return;
    form.post(route('delinquency.tag', tagging.value.id), {
        preserveScroll: true,
        onSuccess: () => (tagging.value = null),
    });
}

const tagTone: Record<string, string> = {
    followed_up: 'border-blue-200 bg-blue-50 text-blue-800',
    justified: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    escalated: 'border-rose-200 bg-rose-50 text-rose-800',
};
// Same modal field styles as the other admin pages (e.g. people/Index.vue).
const inputClass =
    'w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 placeholder-slate-400 shadow-sm';
const labelClass = 'mb-1.5 block text-sm font-medium text-slate-700';
const fieldClass =
    'h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/30';
</script>

<template>
    <Head title="Delinquency Monitor" />
    <AppLayout :breadcrumbs="[{ title: 'Delinquency Monitor', href: '/delinquency-monitor' }]">
        <div class="flex min-h-screen w-full flex-col gap-4 bg-slate-50 p-4">
            <div class="flex flex-wrap items-end gap-3 sm:justify-end">
                <h1 class="sr-only">Delinquency Monitor</h1>
                <p class="text-xs text-slate-500">
                    As of {{ asOf }} · <strong class="text-slate-700">{{ rows.length }}</strong> delinquent ·
                    <strong class="text-slate-700">{{ untaggedCount }}</strong> not yet tagged
                </p>
            </div>

            <div class="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3">
                <div class="flex flex-col gap-1">
                    <label for="delinquency_search" class="text-xs font-medium text-slate-600">Search</label>
                    <div class="relative">
                        <Search class="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
                        <input
                            id="delinquency_search"
                            v-model="search"
                            type="search"
                            placeholder="Barcode or subject"
                            :class="[fieldClass, 'w-60 pl-8']"
                        />
                    </div>
                </div>
                <div class="flex flex-col gap-1">
                    <label for="delinquency_office" class="text-xs font-medium text-slate-600">Office</label>
                    <select id="delinquency_office" v-model="officeFilter" :class="fieldClass">
                        <option value="">All offices</option>
                        <option v-for="office in offices" :key="office.id" :value="office.id">{{ office.code }} · {{ office.name }}</option>
                    </select>
                </div>
                <div class="flex flex-col gap-1">
                    <label for="delinquency_tagged" class="text-xs font-medium text-slate-600">Tag</label>
                    <select id="delinquency_tagged" v-model="tagFilter" :class="fieldClass">
                        <option value="all">All</option>
                        <option value="untagged">Not yet tagged</option>
                        <option value="tagged">Tagged</option>
                    </select>
                </div>
            </div>

            <section class="overflow-x-auto rounded-lg border border-slate-200 bg-white" aria-label="Delinquent documents">
                <table class="w-full text-left text-sm text-slate-700">
                    <thead class="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <tr>
                            <th class="px-4 py-2 font-medium">Barcode</th>
                            <th class="px-4 py-2 font-medium">Subject Matter</th>
                            <th class="px-4 py-2 font-medium">Office</th>
                            <th class="px-4 py-2 font-medium">Held since</th>
                            <th class="px-4 py-2 font-medium">Over by</th>
                            <th class="px-4 py-2 font-medium">ADM tag</th>
                            <th class="px-4 py-2 text-center font-medium">Action</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                        <tr v-for="row in filteredRows" :key="row.id" class="align-top hover:bg-slate-50">
                            <td class="whitespace-nowrap px-4 py-2.5 font-mono">
                                <span v-if="row.details_hidden" class="text-slate-800">{{ row.barcode }}</span>
                                <Link v-else :href="route('documents.show', row.id)" class="text-emerald-700 hover:underline">{{ row.barcode }}</Link>
                            </td>
                            <td class="px-4 py-2.5">
                                <p class="line-clamp-2" :class="row.details_hidden ? 'font-medium text-amber-800' : 'text-slate-800'">
                                    {{ row.subject_matter }}
                                </p>
                                <p class="mt-0.5 text-xs text-slate-500">{{ row.document_type }} · {{ row.category }}</p>
                            </td>
                            <td class="whitespace-nowrap px-4 py-2.5">
                                <span
                                    class="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-xs font-semibold text-slate-700"
                                    :title="row.office?.name"
                                >
                                    {{ row.office?.code }}
                                </span>
                            </td>
                            <td class="whitespace-nowrap px-4 py-2.5 text-xs text-slate-600">{{ row.held_since }}</td>
                            <td class="whitespace-nowrap px-4 py-2.5 font-medium text-rose-700">
                                {{ duration(row.held_minutes - row.allowed_minutes) }}
                                <span class="block text-[11px] font-normal text-slate-500">allowed {{ duration(row.allowed_minutes) }}</span>
                            </td>
                            <td class="max-w-xs px-4 py-2.5">
                                <template v-if="row.tag">
                                    <span class="inline-block rounded border px-1.5 py-0.5 text-xs font-semibold" :class="tagTone[row.tag.tag]">
                                        {{ row.tag.label }}
                                    </span>
                                    <p class="mt-1 line-clamp-3 text-xs text-slate-700">{{ row.tag.note }}</p>
                                    <p class="mt-0.5 text-[11px] text-slate-500">{{ row.tag.tagged_by }} · {{ row.tag.tagged_at }}</p>
                                    <p class="text-[11px]" :class="row.tag.acknowledged_at ? 'text-emerald-700' : 'text-amber-700'">
                                        {{ row.tag.acknowledged_at ? `Noted by ${row.tag.acknowledged_by}` : 'Not yet noted by the office' }}
                                    </p>
                                </template>
                                <span v-else class="text-xs text-slate-500">Not tagged</span>
                            </td>
                            <td class="px-4 py-2.5 text-center">
                                <button
                                    type="button"
                                    class="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                                    :aria-label="`${row.tag ? 'Tag again' : 'Tag'} ${row.barcode}`"
                                    @click="openTag(row)"
                                >
                                    <TagIcon class="h-3.5 w-3.5" aria-hidden="true" /> {{ row.tag ? 'Tag again' : 'Tag' }}
                                </button>
                            </td>
                        </tr>
                        <tr v-if="filteredRows.length === 0">
                            <td colspan="7" class="py-10 text-center text-slate-500">
                                {{
                                    rows.length
                                        ? 'No delinquent documents match the filters.'
                                        : 'No delinquent documents: every office is within its allowed time.'
                                }}
                            </td>
                        </tr>
                    </tbody>
                </table>
            </section>

            <div
                v-if="tagging"
                class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4 backdrop-blur-sm"
                @keydown.esc="tagging = null"
            >
                <div
                    class="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="tag-dialog-title"
                    aria-describedby="tag-dialog-description"
                >
                    <button
                        type="button"
                        class="absolute right-4 top-4 rounded-full p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
                        aria-label="Close"
                        @click="tagging = null"
                    >
                        <X class="h-5 w-5" aria-hidden="true" />
                    </button>

                    <h2 id="tag-dialog-title" class="pr-8 text-lg font-bold tracking-tight text-slate-800">Tag {{ tagging.barcode }}</h2>
                    <p id="tag-dialog-description" class="mb-6 mt-1 pr-8 text-sm text-slate-500">
                        {{ tagging.office?.name }} has held it since {{ tagging.held_since }}. The office sees this tag and note in its inbox.
                    </p>

                    <form class="space-y-4" @submit.prevent="submitTag">
                        <fieldset>
                            <legend :class="labelClass">Tag</legend>
                            <div class="flex flex-wrap gap-2">
                                <label
                                    v-for="option in tags"
                                    :key="option.value"
                                    class="flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-medium shadow-sm transition focus-within:ring-2 focus-within:ring-emerald-500/40"
                                    :class="
                                        form.tag === option.value
                                            ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                    "
                                >
                                    <input v-model="form.tag" type="radio" name="tag" :value="option.value" class="sr-only" />
                                    {{ option.label }}
                                </label>
                            </div>
                            <InputError :message="form.errors.tag" />
                        </fieldset>

                        <div>
                            <label for="tag_note" :class="labelClass">Note for the office</label>
                            <textarea
                                id="tag_note"
                                ref="noteField"
                                v-model="form.note"
                                rows="3"
                                maxlength="500"
                                aria-describedby="tag_note_hint"
                                :class="inputClass"
                            ></textarea>
                            <p id="tag_note_hint" class="mt-1 text-xs text-slate-500">
                                E.g. who you talked to, why it is late, or what the office must do.
                            </p>
                            <InputError :message="form.errors.note" />
                        </div>

                        <div class="flex justify-end gap-3 pt-3">
                            <button
                                type="submit"
                                class="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
                                :disabled="form.processing"
                            >
                                {{ form.processing ? 'Saving...' : 'Save Tag' }}
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    </AppLayout>
</template>
