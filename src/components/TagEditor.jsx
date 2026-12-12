import React, { useState } from 'react';
import { parseTags } from '../utils.js';

// === 自訂標籤輸入器元件 ===
const TagEditor = ({ tagsString, onChange }) => {
    const [text, setText] = useState('');
    const tags = parseTags(tagsString);

    const addTag = (val) => {
        const newTag = val.trim().replace(/[,，]/g, '');
        if (newTag && !tags.includes(newTag)) {
            onChange([...tags, newTag].join(', '));
        }
        setText('');
    };

    const removeTag = (tagToRemove) => {
        onChange(tags.filter(t => t !== tagToRemove).join(', '));
    };

    return (
        <div className="flex flex-col border border-gray-300 rounded-lg bg-white overflow-hidden focus-within:ring-2 focus-within:ring-blue-500 transition-all shadow-sm">
            <div className="flex flex-wrap gap-1 p-1.5 md:p-2 items-center min-h-[36px] md:min-h-[42px]">
                {tags.map(tag => (
                    <span key={tag} className="bg-indigo-100 text-indigo-700 text-xs px-2 py-0.5 md:px-2.5 md:py-1 rounded flex items-center gap-1 font-bold border border-indigo-200">
                        {tag} <i className="fa-solid fa-xmark cursor-pointer hover:text-red-500 rounded-full hover:bg-indigo-200 p-0.5 transition-colors" onClick={() => removeTag(tag)}></i>
                    </span>
                ))}
                <input
                    type="text"
                    list="list-categories"
                    placeholder={tags.length === 0 ? "新增分類標籤..." : "新增標籤..."}
                    className="flex-1 outline-none text-xs md:text-sm min-w-[100px] bg-transparent p-1"
                    value={text}
                    onChange={e => {
                        const val = e.target.value;
                        if (val.includes(',') || val.includes('，')) {
                            addTag(val);
                        } else {
                            setText(val);
                        }
                    }}
                    onKeyDown={e => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            addTag(text);
                        } else if (e.key === 'Backspace' && text === '' && tags.length > 0) {
                            removeTag(tags[tags.length - 1]);
                        }
                    }}
                    onBlur={() => { if(text) addTag(text); }}
                />
            </div>
        </div>
    );
};

export default TagEditor;
