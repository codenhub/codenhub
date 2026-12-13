<div>
    <form wire:submit="add" wire:loading.class="opacity-50 pointer-events-none">
        <input type="text" wire:model="title">
        <button type="submit">Add <span wire:loading class="spinner"></span></button>
    </form>
    <ul>
        @foreach ($todos as $todo)
            <li @class(['todo', 'todo-done' => $todo->done, 'font-bold' => $todo->pinned]) wire:key="{{ $todo->id }}">
                {{ $todo->title }}
            </li>
        @endforeach
    </ul>
</div>
